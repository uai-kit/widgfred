import Foundation

// The tap queue (plan S5, S6): taps the phone couldn't send yet, kept in the App Group so the app and the widget
// extension share them. Every change runs under a file lock (`flock`), so both processes can write at once.

public enum TapKind: String, Codable, Equatable, Sendable {
    case change, check, undo
}

/// One tap waiting to be sent, or an undo waiting to be sent.
///
/// For an `undo` entry, `requestId` is the id of the tap it undoes (that is what `POST /v1/device/undo` takes), so an
/// undo is found next to its tap by `requestId` and kind.
public struct QueuedTap: Codable, Equatable, Sendable, Identifiable {
    /// A sender that claimed an entry and didn't finish within this time is assumed gone; the entry can be claimed again.
    public static let claimTimeout: TimeInterval = 60

    public var requestId: String
    public var definitionId: String
    public var kind: TapKind
    /// The JSON request body, with `requestId` and `day` already in it. Sending a tap twice is safe.
    public var body: String
    /// The tap's day (`YYYY-MM-DD`) in `timeZone`; nil when no snapshot had told the phone the zone.
    public var day: String?
    /// The snapshot's zone `day` was taken in (expiry uses the same zone).
    public var timeZone: String?
    /// The tapped action's `variant` key, to show its result before the server confirms.
    public var variant: String?
    public var createdAt: Date
    /// Set while a sender is sending the entry.
    public var sendingSince: Date?
    /// A send was started at least once, so the server may already have it.
    public var attempted: Bool

    public init(
        requestId: String, definitionId: String, kind: TapKind, body: String, day: String?, timeZone: String?,
        variant: String?, createdAt: Date, sendingSince: Date? = nil, attempted: Bool = false
    ) {
        self.requestId = requestId; self.definitionId = definitionId; self.kind = kind; self.body = body
        self.day = day; self.timeZone = timeZone; self.variant = variant; self.createdAt = createdAt
        self.sendingSince = sendingSince; self.attempted = attempted
    }

    public var id: String { "\(kind.rawValue):\(requestId)" }

    /// A sender is working on it and hasn't been silent for `claimTimeout` yet.
    public func hasLiveClaim(now: Date) -> Bool {
        guard let sendingSince else { return false }
        return now.timeIntervalSince(sendingSince) < Self.claimTimeout
    }

    /// Dropped when older than 23 h (the server remembers a `requestId` for 24 h) or when its day is before yesterday
    /// in its zone (the server accepts today and yesterday only).
    func isExpired(now: Date) -> Bool {
        if now.timeIntervalSince(createdAt) > TapQueue.maxAge { return true }
        if let day, let yesterday = TapDay.yesterday(of: now, timeZone: timeZone) { return day < yesterday }
        return false
    }

    private enum Keys: String, CodingKey {
        case requestId, definitionId, kind, body, day, timeZone, variant, createdAt, sendingSince, attempted
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        requestId = try c.decode(String.self, forKey: .requestId)
        definitionId = try c.decode(String.self, forKey: .definitionId)
        kind = try c.decode(TapKind.self, forKey: .kind)
        body = try c.decode(String.self, forKey: .body)
        day = try c.decodeIfPresent(String.self, forKey: .day)
        timeZone = try c.decodeIfPresent(String.self, forKey: .timeZone)
        variant = try c.decodeIfPresent(String.self, forKey: .variant)
        createdAt = try c.decode(Date.self, forKey: .createdAt)
        sendingSince = try c.decodeIfPresent(Date.self, forKey: .sendingSince)
        attempted = try c.decodeIfPresent(Bool.self, forKey: .attempted) ?? false
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(requestId, forKey: .requestId)
        try c.encode(definitionId, forKey: .definitionId)
        try c.encode(kind, forKey: .kind)
        try c.encode(body, forKey: .body)
        try c.encodeIfPresent(day, forKey: .day)
        try c.encodeIfPresent(timeZone, forKey: .timeZone)
        try c.encodeIfPresent(variant, forKey: .variant)
        try c.encode(createdAt, forKey: .createdAt)
        try c.encodeIfPresent(sendingSince, forKey: .sendingSince)
        try c.encode(attempted, forKey: .attempted)
    }
}

/// The latest tap of a definition: what the Undo button undoes, for `window` seconds.
public struct LastTap: Codable, Equatable, Sendable {
    public static let window: TimeInterval = 60

    public var definitionId: String
    public var requestId: String
    public var at: Date

    public init(definitionId: String, requestId: String, at: Date) {
        self.definitionId = definitionId; self.requestId = requestId; self.at = at
    }

    /// When the Undo button goes away.
    public var expiresAt: Date { at.addingTimeInterval(Self.window) }

    public func isUndoable(now: Date) -> Bool { now >= at && now < expiresAt }
}

/// What the app page says about a definition's queue.
public struct PendingCounts: Equatable, Sendable {
    /// Entries still waiting to be sent.
    public var waiting: Int
    /// Taps dropped (too old, or rejected after the fact) since the user last looked.
    public var couldntSave: Int

    public init(waiting: Int, couldntSave: Int) { self.waiting = waiting; self.couldntSave = couldntSave }

    /// "3 changes waiting to sync"; nil when none.
    public var waitingText: String? {
        waiting > 0 ? "\(waiting) \(waiting == 1 ? "change" : "changes") waiting to sync" : nil
    }

    /// "2 couldn't be saved"; nil when none.
    public var couldntSaveText: String? {
        couldntSave > 0 ? "\(couldntSave) couldn't be saved" : nil
    }
}

/// How a sender ends a claim.
public enum TapFinish: Equatable, Sendable {
    /// The server has it (or answered that nothing is left to do): remove the entry.
    case sent
    /// Couldn't reach the server: keep the entry (still `attempted`) and release the claim.
    case retry
    /// The server refused it: remove the entry and the undo queued behind it. `counted`: it adds to "couldn't be saved".
    case dropped(counted: Bool)
}

/// What `planUndo` did to the queue.
public enum UndoPlan: Equatable, Sendable {
    /// The tap was never attempted: it is gone, nothing will be sent.
    case removed
    /// The tap was attempted but nobody is sending it: it became a server undo in the same place.
    case replaced
    /// The tap is being sent right now: an undo entry sits right behind it.
    case behindClaim
    /// The tap isn't in the queue (it was sent): a server undo was appended.
    case send
    /// The queue file couldn't be written: nothing changed, the tap stands.
    case notSaved
}

struct TapState: Codable, Equatable {
    var entries: [QueuedTap] = []
    /// Taps dropped per definition ("couldn't be saved").
    var dropped: [String: Int] = [:]
    var lastTaps: [String: LastTap] = [:]

    init() {}

    private enum Keys: String, CodingKey { case entries, dropped, lastTaps }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        entries = ((try? c.decode([Lossy<QueuedTap>].self, forKey: .entries)) ?? []).compactMap(\.value)
        dropped = (try? c.decode([String: Int].self, forKey: .dropped)) ?? [:]
        lastTaps = (try? c.decode([String: LastTap].self, forKey: .lastTaps)) ?? [:]
    }
}

/// The queue in a directory of the App Group. Every instance on the same directory shares the same file, so the app
/// and the widget extension each make their own. Reads never block; changes run under a file lock.
public struct TapQueue: Sendable {
    /// Entries older than this are dropped (the server keeps a `requestId` for 24 h).
    public static let maxAge: TimeInterval = 23 * 3600

    public let directory: URL

    public init(directory: URL) { self.directory = directory }

    /// A directory of its own next to the snapshot cache, so "Clear cache" doesn't lose taps.
    public static func resolve(appGroup: String) -> TapQueue {
        let fm = FileManager.default
        if let container = fm.containerURL(forSecurityApplicationGroupIdentifier: appGroup) {
            return TapQueue(directory: container.appendingPathComponent("widgfred-taps", isDirectory: true))
        }
        let caches = fm.urls(for: .cachesDirectory, in: .userDomainMask).first ?? fm.temporaryDirectory
        return TapQueue(directory: caches.appendingPathComponent("widgfred-taps", isDirectory: true))
    }

    public static var shared: TapQueue { resolve(appGroup: AppConfig.current.appGroup) }

    // MARK: Reading

    public func entries() -> [QueuedTap] { readState().entries }

    /// The queued entries of one definition, oldest first.
    public func pending(definitionId: String) -> [QueuedTap] {
        readState().entries.filter { $0.definitionId == definitionId }
    }

    /// Definitions with something queued, in the order of their oldest entry.
    public func pendingDefinitionIds() -> [String] {
        var seen = Set<String>(), ids: [String] = []
        for e in readState().entries where seen.insert(e.definitionId).inserted { ids.append(e.definitionId) }
        return ids
    }

    public func counts(definitionId: String) -> PendingCounts {
        let s = readState()
        return PendingCounts(waiting: s.entries.filter { $0.definitionId == definitionId }.count, couldntSave: s.dropped[definitionId] ?? 0)
    }

    /// All definitions together (Diagnostics).
    public func totals() -> PendingCounts {
        let s = readState()
        return PendingCounts(waiting: s.entries.count, couldntSave: s.dropped.values.reduce(0, +))
    }

    /// The tap the Undo button of this definition undoes, while its 60 s window is open.
    public func lastTap(definitionId: String, now: Date = Date()) -> LastTap? {
        readState().lastTaps[definitionId].flatMap { $0.isUndoable(now: now) ? $0 : nil }
    }

    /// What a widget of this snapshot's definition shows (see `TapDisplay`).
    public func display(for snapshot: Snapshot) -> TapDisplayChoice {
        TapDisplay.choose(for: snapshot, pending: pending(definitionId: snapshot.definitionId))
    }

    /// What a mini-app screen shows, using the screen already loaded.
    public func display(for screen: ScreenSnapshot) -> TapDisplayChoice {
        TapDisplay.choose(for: screen, pending: pending(definitionId: screen.definitionId))
    }

    // MARK: Writing

    /// Adds a tap behind everything already queued. A change or check also becomes the definition's `lastTap`.
    /// Returns false when the queue file couldn't be written (the tap is not saved on this phone).
    @discardableResult
    public func append(_ tap: QueuedTap) -> Bool {
        lockedSaving { s in
            s.entries.append(tap)
            if tap.kind != .undo {
                s.lastTaps[tap.definitionId] = LastTap(definitionId: tap.definitionId, requestId: tap.requestId, at: tap.createdAt)
            }
        }.saved
    }

    /// Takes the oldest entry of the definition for sending: marks it `sendingSince` and `attempted`. Nil when nothing is
    /// queued or a live claim holds the definition (its newer entries wait behind it). An abandoned claim (older than
    /// 60 s) is taken again, before anything newer.
    public func claim(definitionId: String, now: Date = Date()) -> QueuedTap? {
        locked { s in
            guard let i = s.entries.firstIndex(where: { $0.definitionId == definitionId }) else { return nil }
            if s.entries[i].hasLiveClaim(now: now) { return nil }
            s.entries[i].sendingSince = now
            s.entries[i].attempted = true
            return s.entries[i]
        }
    }

    /// Ends a claim. A sender whose claim was taken over (it was abandoned) can't release the newer claim.
    public func finish(_ claimed: QueuedTap, as result: TapFinish) {
        locked { s in
            guard let i = s.entries.firstIndex(where: { $0.id == claimed.id }) else { return }
            switch result {
            case .sent:
                s.entries.remove(at: i)
            case .retry:
                if Self.sameClaim(s.entries[i].sendingSince, claimed.sendingSince) { s.entries[i].sendingSince = nil }
            case .dropped(let counted):
                let dropped = s.entries.remove(at: i)
                Self.forgetUndo(of: dropped, in: &s)
                if dropped.kind == .undo {
                    if counted { s.dropped[dropped.definitionId, default: 0] += 1 }
                } else {
                    // The undo behind a dropped tap has nothing to undo.
                    s.entries.removeAll { $0.kind == .undo && $0.requestId == dropped.requestId && $0.definitionId == dropped.definitionId }
                    if counted { s.dropped[dropped.definitionId, default: 0] += 1 }
                }
            }
        }
    }

    /// Drops what has expired (see `QueuedTap.isExpired`), except entries a sender is working on. Dropped taps count as
    /// "couldn't be saved", and so does an expired undo whose tap isn't dropped with it. Returns the dropped entries.
    @discardableResult
    public func expire(now: Date = Date()) -> [QueuedTap] {
        locked { s in
            let expired = s.entries.filter { !$0.hasLiveClaim(now: now) && $0.isExpired(now: now) }
            guard !expired.isEmpty else { return [] }
            let ids = Set(expired.map(\.id))
            let lostTaps = expired.filter { $0.kind != .undo }
            // An undo the user was promised that never got through (its tap isn't lost with it).
            let lostUndos = expired.filter { u in
                u.kind == .undo && !lostTaps.contains { $0.requestId == u.requestId && $0.definitionId == u.definitionId }
            }
            s.entries.removeAll { e in
                ids.contains(e.id)
                    || (e.kind == .undo && lostTaps.contains { $0.requestId == e.requestId && $0.definitionId == e.definitionId })
            }
            for tap in lostTaps {
                s.dropped[tap.definitionId, default: 0] += 1
                Self.forgetUndo(of: tap, in: &s)
            }
            for undo in lostUndos { s.dropped[undo.definitionId, default: 0] += 1 }
            return expired
        }
    }

    /// Undo of the tap `requestId`, decided under the lock so it can't race a sender. `day` and `timeZone` only matter when
    /// the tap is no longer queued (the undo entry then takes them). Clears the definition's `lastTap`: there is no undo chain.
    public func planUndo(definitionId: String, requestId: String, now: Date = Date(), day: String?, timeZone: String?) -> UndoPlan {
        let (plan, saved) = lockedSaving { (s: inout TapState) -> UndoPlan in
            if s.lastTaps[definitionId]?.requestId == requestId { s.lastTaps[definitionId] = nil }
            func undoEntry(of tap: QueuedTap?, attempted: Bool) -> QueuedTap {
                QueuedTap(
                    requestId: requestId, definitionId: definitionId, kind: .undo,
                    body: TapBody.json(UndoRequestBody(definitionId: definitionId, requestId: requestId)),
                    day: tap?.day ?? day, timeZone: tap?.timeZone ?? timeZone, variant: nil, createdAt: now, attempted: attempted
                )
            }
            guard let i = s.entries.firstIndex(where: { $0.kind != .undo && $0.requestId == requestId && $0.definitionId == definitionId }) else {
                if !s.entries.contains(where: { $0.kind == .undo && $0.requestId == requestId && $0.definitionId == definitionId }) {
                    s.entries.append(undoEntry(of: nil, attempted: false))
                }
                return .send
            }
            let tap = s.entries[i]
            if !tap.attempted {
                s.entries.remove(at: i)
                return .removed
            }
            if tap.hasLiveClaim(now: now) {
                s.entries.insert(undoEntry(of: tap, attempted: false), at: i + 1)
                return .behindClaim
            }
            s.entries[i] = undoEntry(of: tap, attempted: true)
            return .replaced
        }
        return saved ? plan : .notSaved
    }

    /// The user has seen the "couldn't be saved" count.
    public func acknowledgeCouldntSave(definitionId: String) {
        locked { s in s.dropped[definitionId] = nil }
    }

    /// Forgets everything (unpair, revoked credential).
    public func wipe() {
        locked { s in s = TapState() }
    }

    // MARK: File

    /// A tap that never reaches the server (refused or expired) has nothing to undo: its Undo button goes away.
    private static func forgetUndo(of tap: QueuedTap, in s: inout TapState) {
        guard tap.kind != .undo, s.lastTaps[tap.definitionId]?.requestId == tap.requestId else { return }
        s.lastTaps[tap.definitionId] = nil
    }

    private static func sameClaim(_ a: Date?, _ b: Date?) -> Bool {
        guard let a, let b else { return a == nil && b == nil }
        return abs(a.timeIntervalSince(b)) < 0.001
    }

    private var stateURL: URL { directory.appendingPathComponent("taps.json") }
    private var lockURL: URL { directory.appendingPathComponent("taps.lock") }

    private func readState() -> TapState {
        guard let data = try? Data(contentsOf: stateURL) else { return TapState() }
        return (try? Self.decoder.decode(TapState.self, from: data)) ?? TapState()
    }

    private func locked<T>(_ body: (inout TapState) -> T) -> T { lockedSaving(body).value }

    /// Runs `body` on the current state under an exclusive file lock and saves the result when it changed. `saved` is false
    /// when a change couldn't be written. Best effort on the lock only: if the lock file can't be opened the change still
    /// goes through (a missing App Group is the only reason). A queue file this build can't read is moved aside
    /// (`taps.unreadable-<time>.json`) before it is replaced, so its taps are not silently overwritten.
    private func lockedSaving<T>(_ body: (inout TapState) -> T) -> (value: T, saved: Bool) {
        let fm = FileManager.default
        try? fm.createDirectory(at: directory, withIntermediateDirectories: true)
        let fd = open(lockURL.path, O_CREAT | O_RDWR, 0o644)
        if fd >= 0 { flock(fd, LOCK_EX) }
        defer { if fd >= 0 { flock(fd, LOCK_UN); close(fd) } }
        var state = TapState()
        if let data = try? Data(contentsOf: stateURL) {
            if let decoded = try? Self.decoder.decode(TapState.self, from: data) {
                state = decoded
            } else {
                let aside = directory.appendingPathComponent("taps.unreadable-\(Int(Date().timeIntervalSince1970))-\(UUID().uuidString.prefix(8)).json")
                try? fm.moveItem(at: stateURL, to: aside)
            }
        }
        let before = state
        let result = body(&state)
        guard state != before else { return (result, true) }
        guard let data = try? Self.encoder.encode(state) else { return (result, false) }
        do {
            try data.write(to: stateURL, options: .atomic)
            return (result, true)
        } catch {
            return (result, false)
        }
    }

    private static var encoder: JSONEncoder {
        let e = JSONEncoder()
        e.dateEncodingStrategy = .secondsSince1970
        return e
    }

    private static var decoder: JSONDecoder {
        let d = JSONDecoder()
        d.dateDecodingStrategy = .secondsSince1970
        return d
    }
}

/// `YYYY-MM-DD` in a named zone (never the phone's).
public enum TapDay {
    /// The day `date` falls on in the IANA zone `timeZone`; nil when the zone is missing or unknown.
    public static func string(for date: Date, timeZone: String?) -> String? {
        guard let calendar = calendar(timeZone) else { return nil }
        return format(calendar.dateComponents([.year, .month, .day], from: date))
    }

    /// The day before the one `date` falls on in `timeZone`.
    public static func yesterday(of date: Date, timeZone: String?) -> String? {
        guard let calendar = calendar(timeZone), let before = calendar.date(byAdding: .day, value: -1, to: date) else { return nil }
        return format(calendar.dateComponents([.year, .month, .day], from: before))
    }

    private static func calendar(_ timeZone: String?) -> Calendar? {
        guard let timeZone, let zone = TimeZone(identifier: timeZone) else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        return calendar
    }

    private static func format(_ c: DateComponents) -> String {
        String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 1, c.day ?? 1)
    }
}

/// Request bodies as stored in the queue: JSON with sorted keys.
enum TapBody {
    static func json(_ value: some Encodable) -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return (try? String(decoding: encoder.encode(value), as: UTF8.self)) ?? "{}"
    }
}
