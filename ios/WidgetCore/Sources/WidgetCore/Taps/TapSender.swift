import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

// Sending taps (plan S5, S6): the intent-facing API of the offline tap queue. Widget intents and mini-app screens call
// `TapSender.shared.change/check`, timeline reloads and the app becoming active call `flush`, the Undo button calls
// `undoLastTap`, and the views read `TapQueue.display(for:)` and `TapQueue.counts(definitionId:)`.

/// What happened to a tap the user just made.
public enum TapOutcome: Equatable, Sendable {
    /// The server has it.
    case sent
    /// Saved on this phone, sent later (no connection, a timeout, a server error, or another sender holds the definition).
    case queued
    /// The server refused it (4xx); the tap is dropped. Carries the text to show.
    case failed(String)
    /// No credential, or it was revoked (local data is wiped).
    case notPaired

    /// The mini-app bar: "Saved" or the offline wording; nil when the tap failed.
    public var barText: String? {
        switch self {
        case .sent: TapWording.saved
        case .queued: TapWording.savedOffline
        case .failed, .notPaired: nil
        }
    }
}

public enum UndoOutcome: Equatable, Sendable {
    /// Undone: nothing was sent, or the server put the value back.
    case undone
    /// The undo waits in the queue and goes out when the phone is back online.
    case queued
    /// "Can't undo, it changed since", "Too late to undo" or the server's error.
    case failed(String)
    case notPaired
    /// The tap isn't the latest of its definition any more, or its 60 s are over.
    case nothingToUndo
}

/// What a flush did.
public struct FlushReport: Equatable, Sendable {
    public var sent = 0
    public var dropped = 0
    /// Taps dropped because they were too old ("couldn't be saved").
    public var expired = 0
    /// Entries still queued afterwards (all definitions).
    public var remaining = 0
    public var revoked = false
}

/// What to do with a failed send.
public enum TapFailure: Equatable, Sendable {
    /// Keep it queued: no connection, a timeout, DNS, a lost connection, a server error.
    case queue
    /// The server refused it for good; show the text.
    case drop(message: String)
    /// 401: the credential was revoked; local data is wiped.
    case revoked
    /// Nothing is left to do: the entry counts as sent.
    case done
}

public enum TapErrorPolicy {
    public static func classify(_ error: Error, for tap: QueuedTap) -> TapFailure {
        guard let api = error as? APIError else { return .queue }
        switch api {
        case .revoked:
            return .revoked
        case .transport, .invalidResponse, .notPaired:
            return .queue
        case .decoding:
            // A 2xx whose body this build can't read: the server did it.
            return .done
        case .notFound:
            guard tap.kind == .undo else { return .drop(message: api.localizedDescription) }
            // The server never saw this id: for a tap that was attempted that means it never arrived, so it is undone.
            return tap.attempted ? .done : .drop(message: TapWording.undoTooLate)
        case .invalidCode:
            return .drop(message: api.localizedDescription)
        case .http(let status, let code, _):
            if tap.kind == .undo, status == 409 {
                switch code {
                case "changed_since": return .drop(message: TapWording.undoChangedSince)
                case "too_late": return .drop(message: TapWording.undoTooLate)
                default: break
                }
            }
            // Server trouble and "slow down" pass; every other 4xx is a final answer.
            if status >= 500 || status == 408 || status == 429 { return .queue }
            return .drop(message: api.localizedDescription)
        }
    }
}

public struct TapSender: Sendable {
    public let queue: TapQueue
    public let cache: SnapshotCache
    private let makeClient: @Sendable () -> APIClient?
    private let onRevoked: @Sendable () -> Void

    /// `client`: the API client for the stored credential, nil when not paired. `onRevoked`: wipes local data.
    public init(
        queue: TapQueue, cache: SnapshotCache, client: @escaping @Sendable () -> APIClient?,
        onRevoked: @escaping @Sendable () -> Void
    ) {
        self.queue = queue; self.cache = cache; self.makeClient = client; self.onRevoked = onRevoked
    }

    /// The app's and the extension's sender: shared queue and cache, the stored credential, `Session.wipeLocalData` on a 401.
    public static var shared: TapSender {
        TapSender(
            queue: .shared, cache: .shared,
            client: { CredentialStore.shared.load().flatMap { try? APIClient(credentials: $0) } },
            onRevoked: { Session.wipeLocalData() }
        )
    }

    // MARK: Taps

    /// Queues a value change and sends it (older queued taps of the definition go first). `variant`: the tapped action's
    /// `variant` key (empty counts as none). `timeZone`: a mini-app screen passes its loaded screen's zone; otherwise the
    /// cached snapshot's zone decides the tap's day.
    public func change(
        definitionId: String, store: String, item: String, operation: ChangeOperation, variant: String?,
        timeZone: String? = nil, now: Date = Date()
    ) async -> TapOutcome {
        let requestId = ChangeRequestID.make()
        let (zone, day) = tapDay(definitionId: definitionId, timeZone: timeZone, now: now)
        let body = ChangeRequestBody(definitionId: definitionId, store: store, item: item, requestId: requestId, operation: operation, day: day)
        return await submit(requestId: requestId, definitionId: definitionId, kind: .change, body: body, zone: zone, day: day, variant: variant, now: now)
    }

    /// Queues a check-in and sends it. `done` is the wanted state (the opposite of what the widget showed).
    public func check(
        definitionId: String, list: String, item: String, done: Bool, variant: String?,
        timeZone: String? = nil, now: Date = Date()
    ) async -> TapOutcome {
        let requestId = ChangeRequestID.make()
        let (zone, day) = tapDay(definitionId: definitionId, timeZone: timeZone, now: now)
        let body = CheckRequestBody(definitionId: definitionId, list: list, item: item, done: done, requestId: requestId, day: day)
        return await submit(requestId: requestId, definitionId: definitionId, kind: .check, body: body, zone: zone, day: day, variant: variant, now: now)
    }

    /// Undoes the latest tap of the definition, `requestId` being the one the Undo button was made for. See `UndoPlan` for
    /// what happens to the queue; an undo of a tap the server has goes through `POST /v1/device/undo`.
    public func undoLastTap(definitionId: String, requestId: String, now: Date = Date()) async -> UndoOutcome {
        guard let last = queue.lastTap(definitionId: definitionId, now: now), last.requestId == requestId else {
            return .nothingToUndo
        }
        let (zone, day) = tapDay(definitionId: definitionId, timeZone: nil, now: now)
        switch queue.planUndo(definitionId: definitionId, requestId: requestId, now: now, day: day, timeZone: zone) {
        case .removed:
            return .undone
        case .notSaved:
            return .failed(TapWording.couldntSaveHere)
        case .replaced, .behindClaim, .send:
            let own = "\(TapKind.undo.rawValue):\(requestId)"
            let report = await drain(definitionId: definitionId, now: now, own: own)
            if report.revoked || report.notPaired { return .notPaired }
            if let message = report.droppedMessages[own] { return .failed(message) }
            return queue.entries().contains { $0.id == own } ? .queued : .undone
        }
    }

    // MARK: Flushing

    /// Sends what is queued, oldest first per definition: expires what is too old, then sends each definition's entries in
    /// order until one can't be sent. Call it on each widget timeline reload and when the app becomes active.
    @discardableResult
    public func flush(definitionId: String? = nil, now: Date = Date()) async -> FlushReport {
        var report = FlushReport()
        report.expired = queue.expire(now: now).count
        let definitions = definitionId.map { [$0] } ?? queue.pendingDefinitionIds()
        for id in definitions {
            let drained = await drain(definitionId: id, now: now, own: nil)
            report.sent += drained.sent
            report.dropped += drained.droppedMessages.count
            if drained.revoked { report.revoked = true; break }
        }
        report.remaining = queue.entries().count
        return report
    }

    // MARK: Internals

    private struct Drain {
        var sent = 0
        var droppedMessages: [String: String] = [:]
        var revoked = false
        var notPaired = false
    }

    /// The zone and the day (in that zone) of a tap made now; both nil when no zone is known.
    private func tapDay(definitionId: String, timeZone: String?, now: Date) -> (zone: String?, day: String?) {
        let zone = timeZone ?? cache.timeZone(definitionId: definitionId)
        guard let day = TapDay.string(for: now, timeZone: zone) else { return (nil, nil) }
        return (zone, day)
    }

    private func submit(
        requestId: String, definitionId: String, kind: TapKind, body: some Encodable, zone: String?, day: String?,
        variant: String?, now: Date
    ) async -> TapOutcome {
        guard makeClient() != nil else { return .notPaired }
        let tap = QueuedTap(
            requestId: requestId, definitionId: definitionId, kind: kind, body: TapBody.json(body), day: day, timeZone: zone,
            variant: variant.flatMap { $0.isEmpty ? nil : $0 }, createdAt: now
        )
        queue.expire(now: now)
        // Not saved on this phone: say so now rather than report it as sent later.
        guard queue.append(tap) else { return .failed(TapWording.couldntSaveHere) }
        let report = await drain(definitionId: definitionId, now: now, own: tap.id)
        if report.revoked || report.notPaired { return .notPaired }
        if let message = report.droppedMessages[tap.id] { return .failed(message) }
        return queue.entries().contains { $0.id == tap.id } ? .queued : .sent
    }

    /// Claims and sends the definition's entries one by one, oldest first, until none is left, a live claim of another
    /// sender holds it, or one can't be sent now. `own`: the entry the caller shows the result of, so its refusal is
    /// reported to the caller instead of counted as "couldn't be saved".
    private func drain(definitionId: String, now: Date, own: String?) async -> Drain {
        var report = Drain()
        guard let client = makeClient() else {
            report.notPaired = true
            return report
        }
        while let claimed = queue.claim(definitionId: definitionId, now: now) {
            do {
                try await client.deliver(claimed)
                queue.finish(claimed, as: .sent)
                report.sent += 1
            } catch {
                switch TapErrorPolicy.classify(error, for: claimed) {
                case .done:
                    queue.finish(claimed, as: .sent)
                    report.sent += 1
                case .queue:
                    queue.finish(claimed, as: .retry)
                    return report
                case .revoked:
                    onRevoked()
                    report.revoked = true
                    return report
                case .drop(let message):
                    // Counted unless the person who tapped sees the message now (a refused undo too: it was promised).
                    queue.finish(claimed, as: .dropped(counted: claimed.id != own))
                    report.droppedMessages[claimed.id] = message
                }
            }
        }
        return report
    }
}
