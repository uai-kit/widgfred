import XCTest
@testable import WidgetCore

/// URLProtocol stub for tap requests: each request is answered by `handler`, which can also fail like a dead network.
/// Separate from `StubURLProtocol` so these tests never share state with it. XCTest runs tests serially.
final class TapStub: URLProtocol, @unchecked Sendable {
    enum Reply: Sendable {
        case status(Int, String)
        case fail(URLError.Code)
    }

    struct Seen: @unchecked Sendable {
        let path: String
        let body: [String: Any]
        var string: String
    }

    typealias Handler = @Sendable (Seen) -> Reply
    nonisolated(unsafe) private static var handler: Handler?
    nonisolated(unsafe) private static var log: [Seen] = []
    private static let lock = NSLock()

    static func install(_ h: @escaping Handler) { lock.withLock { handler = h; log = [] } }
    static var seen: [Seen] { lock.withLock { log } }
    static var paths: [String] { seen.map(\.path) }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let raw = bodyData(of: request) ?? Data()
        let body = (try? JSONSerialization.jsonObject(with: raw) as? [String: Any]) ?? [:]
        let seen = Seen(path: request.url?.path ?? "", body: body, string: String(decoding: raw, as: UTF8.self))
        let h = Self.lock.withLock { () -> Handler? in Self.log.append(seen); return Self.handler }
        switch h?(seen) ?? .fail(.badServerResponse) {
        case .fail(let code):
            client?.urlProtocol(self, didFailWithError: URLError(code))
        case .status(let status, let body):
            let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: [:])!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(body.utf8))
            client?.urlProtocolDidFinishLoading(self)
        }
    }
    override func stopLoading() {}
}

/// The stub handlers read the fixed replies below from `@Sendable` closures, so the test case is marked Sendable
/// (its only state is immutable).
final class TapSenderTests: XCTestCase, @unchecked Sendable {
    /// 2026-12-19T20:00Z: Dec 19 in UTC, but Dec 20 (09:00) in Auckland.
    let now = ISODate.parse("2026-12-19T20:00:00Z")!

    final class Box: @unchecked Sendable {
        private let lock = NSLock()
        private var n = 0
        func bump() { lock.withLock { n += 1 } }
        var count: Int { lock.withLock { n } }
    }

    struct Rig {
        let queue: TapQueue
        let cache: SnapshotCache
        let sender: TapSender
        let revoked: Box
    }

    func rig(paired: Bool = true, zone: String? = "Pacific/Auckland") -> Rig {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("widgfred-taps-\(UUID().uuidString)")
        let queue = TapQueue(directory: dir.appendingPathComponent("taps"))
        let cache = SnapshotCache(directory: dir.appendingPathComponent("cache"))
        if let zone {
            cache.store(
                Snapshot(
                    definitionId: "wd_1", version: 1, family: .systemSmall, generatedAt: "2026-12-19T19:00:00Z", hash: "h",
                    root: .text(TextNode(text: "2")), nextRefresh: "2026-12-19T21:00:00Z", day: "2026-12-20", timeZone: zone
                ),
                etag: nil, fetchedAt: now
            )
        }
        let revoked = Box()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [TapStub.self]
        let session = URLSession(configuration: config)
        let sender = TapSender(
            queue: queue, cache: cache,
            client: { paired ? APIClient(baseURL: URL(string: "http://localhost:8787")!, token: "tok", session: session) : nil },
            onRevoked: { revoked.bump(); queue.wipe() }
        )
        return Rig(queue: queue, cache: cache, sender: sender, revoked: revoked)
    }

    func okValue(_ v: Int = 3) -> TapStub.Reply { .status(200, #"{"value":\#(v),"day":"2026-12-20"}"#) }
    let okCheck: TapStub.Reply = .status(200, #"{"done":true,"day":"2026-12-20"}"#)

    func add(_ r: Rig, variant: String? = "v1", at: Date? = nil) async -> TapOutcome {
        await r.sender.change(
            definitionId: "wd_1", store: "water", item: "glasses", operation: .add(1), variant: variant, now: at ?? now
        )
    }

    // MARK: Request bodies and the tap day

    func testChangeSendsDayInTheSnapshotZoneAndARequestId() async throws {
        TapStub.install { _ in self.okValue() }
        let r = rig()
        let outcome = await add(r)
        XCTAssertEqual(outcome, .sent)
        let seen = try XCTUnwrap(TapStub.seen.last)
        XCTAssertEqual(seen.path, "/v1/device/values")
        XCTAssertEqual(seen.body["day"] as? String, "2026-12-20", "Auckland's day, not the phone's (UTC: 2026-12-19)")
        XCTAssertEqual(seen.body["definitionId"] as? String, "wd_1")
        XCTAssertEqual(seen.body["store"] as? String, "water")
        XCTAssertEqual(seen.body["item"] as? String, "glasses")
        XCTAssertEqual(seen.body["add"] as? Int, 1)
        let requestId = try XCTUnwrap(seen.body["requestId"] as? String)
        XCTAssertFalse(requestId.isEmpty)
        XCTAssertTrue(r.queue.entries().isEmpty)
        XCTAssertEqual(r.queue.lastTap(definitionId: "wd_1", now: now)?.requestId, requestId)
    }

    func testNoCachedSnapshotMeansNoDay() async throws {
        TapStub.install { _ in self.okValue() }
        let r = rig(zone: nil)
        _ = await add(r)
        XCTAssertNil(TapStub.seen.last?.body["day"])
    }

    func testAnExplicitZoneFromAScreenWinsOverTheCache() async throws {
        TapStub.install { _ in self.okValue() }
        let r = rig()
        _ = await r.sender.change(
            definitionId: "wd_1", store: "water", item: "glasses", operation: .add(1), variant: nil, timeZone: "UTC", now: now
        )
        XCTAssertEqual(TapStub.seen.last?.body["day"] as? String, "2026-12-19")
    }

    func testCheckSendsTheWantedStateDayAndRequestId() async throws {
        TapStub.install { _ in self.okCheck }
        let r = rig()
        let outcome = await r.sender.check(definitionId: "wd_1", list: "habits", item: "read", done: true, variant: "v2", now: now)
        XCTAssertEqual(outcome, .sent)
        let seen = try XCTUnwrap(TapStub.seen.last)
        XCTAssertEqual(seen.path, "/v1/device/checks")
        XCTAssertEqual(seen.body["list"] as? String, "habits")
        XCTAssertEqual(seen.body["item"] as? String, "read")
        XCTAssertEqual(seen.body["done"] as? Bool, true)
        XCTAssertEqual(seen.body["day"] as? String, "2026-12-20")
        XCTAssertNotNil(seen.body["requestId"] as? String)
    }

    func testAClearGoesOutAsAnExplicitNull() async throws {
        TapStub.install { _ in self.okValue() }
        let r = rig()
        _ = await r.sender.change(definitionId: "wd_1", store: "mood", item: "m", operation: .clear, variant: nil, now: now)
        XCTAssertTrue(try XCTUnwrap(TapStub.seen.last).string.contains(#""set":null"#))
    }

    // MARK: Which errors queue and which drop

    func testClassification() {
        let tap = QueuedTap(requestId: "r", definitionId: "d", kind: .change, body: "{}", day: nil, timeZone: nil, variant: nil, createdAt: Date(), sendingSince: nil, attempted: false)
        func c(_ e: Error, _ t: QueuedTap? = nil) -> TapFailure { TapErrorPolicy.classify(e, for: t ?? tap) }
        for code: URLError.Code in [.notConnectedToInternet, .timedOut, .cannotFindHost, .dnsLookupFailed, .networkConnectionLost, .cannotConnectToHost] {
            XCTAssertEqual(c(APIError.transport(URLError(code))), .queue, "\(code)")
        }
        XCTAssertEqual(c(APIError.http(status: 500, code: nil, message: nil)), .queue)
        XCTAssertEqual(c(APIError.http(status: 503, code: nil, message: nil)), .queue)
        XCTAssertEqual(c(APIError.http(status: 429, code: nil, message: nil)), .queue)
        XCTAssertEqual(c(APIError.revoked), .revoked)
        guard case .drop = c(APIError.http(status: 400, code: "too_late", message: nil)) else { return XCTFail("400 drops") }
        guard case .drop = c(APIError.http(status: 403, code: nil, message: nil)) else { return XCTFail("403 drops") }
        guard case .drop = c(APIError.http(status: 409, code: "request_conflict", message: nil)) else { return XCTFail("409 drops") }
        guard case .drop = c(APIError.notFound) else { return XCTFail("404 of a tap drops") }
    }

    func testUndoErrorsHaveTheirOwnWording() {
        var undo = QueuedTap(requestId: "r", definitionId: "d", kind: .undo, body: "{}", day: nil, timeZone: nil, variant: nil, createdAt: Date(), sendingSince: nil, attempted: false)
        XCTAssertEqual(TapErrorPolicy.classify(APIError.http(status: 409, code: "changed_since", message: nil), for: undo), .drop(message: "Can't undo, it changed since"))
        XCTAssertEqual(TapErrorPolicy.classify(APIError.http(status: 409, code: "too_late", message: nil), for: undo), .drop(message: "Too late to undo"))
        XCTAssertEqual(TapErrorPolicy.classify(APIError.notFound, for: undo), .drop(message: "Too late to undo"), "an unknown request id of a sent tap")
        undo.attempted = true
        XCTAssertEqual(TapErrorPolicy.classify(APIError.notFound, for: undo), .done, "the tap never arrived")
    }

    func testOfflineQueuesTheTapAttemptedAndShowsTheOfflineBar() async throws {
        TapStub.install { _ in .fail(.notConnectedToInternet) }
        let r = rig()
        let outcome = await add(r)
        XCTAssertEqual(outcome, .queued)
        XCTAssertEqual(outcome.barText, "Saved on this phone. It will sync when you're back online")
        let e = try XCTUnwrap(r.queue.entries().first)
        XCTAssertTrue(e.attempted)
        XCTAssertNil(e.sendingSince, "released after the failure")
        XCTAssertEqual(e.day, "2026-12-20")
        XCTAssertEqual(e.timeZone, "Pacific/Auckland")
        XCTAssertEqual(e.variant, "v1")
        XCTAssertEqual(e.kind, .change)
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(e.body.utf8)) as? [String: Any])
        XCTAssertEqual(body["requestId"] as? String, e.requestId)
        XCTAssertEqual(body["day"] as? String, "2026-12-20")
        XCTAssertEqual(TapOutcome.sent.barText, "Saved")
        XCTAssertNil(TapOutcome.failed("x").barText)
    }

    func testServerErrorQueuesAndBadRequestDropsWithTheError() async throws {
        TapStub.install { _ in .status(503, "{}") }
        let r = rig()
        let queued = await add(r)
        XCTAssertEqual(queued, .queued)
        XCTAssertEqual(r.queue.entries().count, 1)

        TapStub.install { _ in .status(400, #"{"error":"too_late"}"#) }
        let r2 = rig()
        let outcome = await add(r2)
        guard case .failed(let message) = outcome else { return XCTFail("\(outcome)") }
        XCTAssertTrue(message.contains("400"), message)
        XCTAssertTrue(r2.queue.entries().isEmpty, "dropped")
        XCTAssertEqual(r2.queue.counts(definitionId: "wd_1").couldntSave, 0, "the error is shown right away, not counted")
    }

    func testARevokedCredentialWipesLocalData() async {
        TapStub.install { _ in .status(401, #"{"error":"revoked"}"#) }
        let r = rig()
        let outcome = await add(r)
        XCTAssertEqual(outcome, .notPaired)
        XCTAssertEqual(r.revoked.count, 1)
        XCTAssertTrue(r.queue.entries().isEmpty)
    }

    func testATapThatCanNotBeSavedOnThePhoneFailsAndSendsNothing() async throws {
        TapStub.install { _ in self.okValue() }
        let r = rig()
        let blocker = FileManager.default.temporaryDirectory.appendingPathComponent("widgfred-taps-blocked-\(UUID().uuidString)")
        try Data().write(to: blocker)
        let sender = TapSender(
            queue: TapQueue(directory: blocker), cache: r.cache,
            client: { APIClient(baseURL: URL(string: "http://localhost:8787")!, token: "tok", session: .shared) },
            onRevoked: {}
        )
        let outcome = await sender.change(
            definitionId: "wd_1", store: "water", item: "glasses", operation: .add(1), variant: nil, now: now
        )
        XCTAssertEqual(outcome, .failed(TapWording.couldntSaveHere))
        XCTAssertTrue(TapStub.seen.isEmpty, "never reported as sent")
    }

    func testNotPairedSendsAndQueuesNothing() async {
        TapStub.install { _ in self.okValue() }
        let r = rig(paired: false)
        let outcome = await add(r)
        XCTAssertEqual(outcome, .notPaired)
        XCTAssertTrue(TapStub.seen.isEmpty)
        XCTAssertTrue(r.queue.entries().isEmpty)
    }

    // MARK: Order

    func testOlderQueuedTapsGoOutBeforeANewOne() async throws {
        let online = Box()
        TapStub.install { _ in online.count == 0 ? .fail(.timedOut) : self.okValue() }
        let r = rig()
        _ = await r.sender.change(definitionId: "wd_1", store: "water", item: "glasses", operation: .set("a"), variant: nil, now: now)
        _ = await r.sender.change(definitionId: "wd_1", store: "water", item: "glasses", operation: .set("b"), variant: nil, now: now)
        XCTAssertEqual(r.queue.entries().count, 2)
        online.bump()
        let outcome = await r.sender.change(definitionId: "wd_1", store: "water", item: "glasses", operation: .set("c"), variant: nil, now: now)
        XCTAssertEqual(outcome, .sent)
        let order = TapStub.seen.suffix(3).map { $0.body["set"] as? String }
        XCTAssertEqual(order, ["a", "b", "c"])
        XCTAssertTrue(r.queue.entries().isEmpty)
    }

    func testAFailedOlderTapKeepsTheNewOneQueuedBehindIt() async throws {
        TapStub.install { _ in .fail(.notConnectedToInternet) }
        let r = rig()
        _ = await r.sender.change(definitionId: "wd_1", store: "w", item: "g", operation: .set("a"), variant: nil, now: now)
        _ = await r.sender.change(definitionId: "wd_1", store: "w", item: "g", operation: .set("b"), variant: nil, now: now)
        XCTAssertEqual(TapStub.seen.count, 2, "the second tap tries the first one and stops, it never jumps ahead")
        XCTAssertEqual(TapStub.seen.map { $0.body["set"] as? String }, ["a", "a"])
        XCTAssertEqual(r.queue.entries().count, 2)
    }

    func testTwoSendersSendTwoTapsOfOneDefinitionInTapOrder() async throws {
        TapStub.install { _ in self.okValue() }
        let r = rig()
        let other = TapSender(queue: r.queue, cache: r.cache, client: r.senderClient(), onRevoked: {})
        let make: (String, Date) -> QueuedTap = { value, at in
            let body = ChangeRequestBody(definitionId: "wd_1", store: "w", item: "g", requestId: "req-\(value)", operation: .set(value), day: nil)
            return QueuedTap(
                requestId: "req-\(value)", definitionId: "wd_1", kind: .change, body: TapBody.json(body), day: nil, timeZone: nil,
                variant: nil, createdAt: at, sendingSince: nil, attempted: false
            )
        }
        r.queue.append(make("1", now))
        r.queue.append(make("2", now.addingTimeInterval(1)))
        async let a: FlushReport = r.sender.flush(now: now)
        async let b: FlushReport = other.flush(now: now)
        _ = await (a, b)
        XCTAssertEqual(TapStub.seen.map { $0.body["set"] as? String }, ["1", "2"])
        XCTAssertTrue(r.queue.entries().isEmpty)
    }

    func testANewTapWaitsBehindALiveClaimAndAnAbandonedClaimIsResentFirst() async throws {
        TapStub.install { _ in self.okValue() }
        let r = rig()
        r.queue.append(QueuedTap(
            requestId: "first", definitionId: "wd_1", kind: .change,
            body: TapBody.json(ChangeRequestBody(definitionId: "wd_1", store: "w", item: "g", requestId: "first", operation: .set("first"), day: nil)),
            day: nil, timeZone: nil, variant: nil, createdAt: now, sendingSince: nil, attempted: false
        ))
        _ = r.queue.claim(definitionId: "wd_1", now: now)
        let waiting = await r.sender.change(definitionId: "wd_1", store: "w", item: "g", operation: .set("second"), variant: nil, now: now.addingTimeInterval(10))
        XCTAssertEqual(waiting, .queued)
        XCTAssertTrue(TapStub.seen.isEmpty, "nothing is sent while another sender holds the definition")

        let later = await r.sender.change(definitionId: "wd_1", store: "w", item: "g", operation: .set("third"), variant: nil, now: now.addingTimeInterval(61))
        XCTAssertEqual(later, .sent)
        XCTAssertEqual(TapStub.seen.map { $0.body["set"] as? String }, ["first", "second", "third"])
    }

    func testFlushExpiresOldTapsAndCountsThem() async {
        TapStub.install { _ in self.okValue() }
        let r = rig()
        r.queue.append(QueuedTap(
            requestId: "old", definitionId: "wd_1", kind: .change, body: "{}", day: "2026-12-10", timeZone: "UTC",
            variant: nil, createdAt: now.addingTimeInterval(-3600), sendingSince: nil, attempted: true
        ))
        let report = await r.sender.flush(now: now)
        XCTAssertTrue(TapStub.seen.isEmpty)
        XCTAssertEqual(report.expired, 1)
        XCTAssertEqual(r.queue.counts(definitionId: "wd_1").couldntSave, 1)
    }

    func testFlushStopsAtTheFirstOfflineFailureOfADefinitionButGoesOnWithOthers() async {
        TapStub.install { seen in (seen.body["definitionId"] as? String) == "wd_1" ? .fail(.timedOut) : self.okValue() }
        let r = rig()
        func body(_ def: String, _ id: String) -> QueuedTap {
            QueuedTap(
                requestId: id, definitionId: def, kind: .change,
                body: TapBody.json(ChangeRequestBody(definitionId: def, store: "w", item: "g", requestId: id, operation: .add(1), day: nil)),
                day: nil, timeZone: nil, variant: nil, createdAt: now, sendingSince: nil, attempted: false
            )
        }
        r.queue.append(body("wd_1", "a1"))
        r.queue.append(body("wd_1", "a2"))
        r.queue.append(body("wd_2", "b1"))
        let report = await r.sender.flush(now: now)
        XCTAssertEqual(report.sent, 1)
        XCTAssertEqual(report.remaining, 2)
        XCTAssertEqual(r.queue.entries().map(\.requestId), ["a1", "a2"])
    }

    // MARK: Undo

    func testTapTimesOutThenUndoSendsAServerUndoAndA404MeansDone() async throws {
        TapStub.install { _ in .fail(.timedOut) }
        let r = rig()
        _ = await add(r)
        let requestId = try XCTUnwrap(r.queue.entries().first?.requestId)
        XCTAssertTrue(r.queue.entries()[0].attempted)

        TapStub.install { _ in .status(404, #"{"error":"not_found"}"#) }
        let outcome = await r.sender.undoLastTap(definitionId: "wd_1", requestId: requestId, now: now.addingTimeInterval(5))
        XCTAssertEqual(outcome, .undone)
        let seen = try XCTUnwrap(TapStub.seen.last)
        XCTAssertEqual(seen.path, "/v1/device/undo")
        XCTAssertEqual(seen.body["definitionId"] as? String, "wd_1")
        XCTAssertEqual(seen.body["requestId"] as? String, requestId)
        XCTAssertTrue(r.queue.entries().isEmpty)
        XCTAssertNil(r.queue.lastTap(definitionId: "wd_1", now: now), "no undo chain")
    }

    func testUndoOfAQueuedAttemptedTapStaysQueuedWhileOffline() async throws {
        TapStub.install { _ in .fail(.timedOut) }
        let r = rig()
        _ = await add(r)
        let requestId = try XCTUnwrap(r.queue.entries().first?.requestId)
        let outcome = await r.sender.undoLastTap(definitionId: "wd_1", requestId: requestId, now: now.addingTimeInterval(5))
        XCTAssertEqual(outcome, .queued)
        XCTAssertEqual(r.queue.entries().map(\.kind), [.undo])
        TapStub.install { _ in .status(200, #"{"value":2,"day":"2026-12-20"}"#) }
        let report = await r.sender.flush(now: now.addingTimeInterval(30))
        XCTAssertEqual(report.sent, 1)
        XCTAssertTrue(r.queue.entries().isEmpty)
    }

    func testUndoOfANeverAttemptedQueuedTapSendsNothing() async throws {
        TapStub.install { _ in self.okValue() }
        let r = rig()
        r.queue.append(QueuedTap(
            requestId: "blocker", definitionId: "wd_1", kind: .change, body: "{}", day: nil, timeZone: nil,
            variant: nil, createdAt: now.addingTimeInterval(-5), sendingSince: nil, attempted: false
        ))
        _ = r.queue.claim(definitionId: "wd_1", now: now)
        let outcome = await add(r)
        XCTAssertEqual(outcome, .queued)
        let mine = try XCTUnwrap(r.queue.entries().last)
        XCTAssertFalse(mine.attempted)
        let undo = await r.sender.undoLastTap(definitionId: "wd_1", requestId: mine.requestId, now: now.addingTimeInterval(1))
        XCTAssertEqual(undo, .undone)
        XCTAssertEqual(r.queue.entries().map(\.requestId), ["blocker"])
        XCTAssertTrue(TapStub.seen.isEmpty)
    }

    func testUndoRacingAClaimNeverSendsBeforeItsTapAndAFollowingDropDropsIt() async throws {
        TapStub.install { _ in self.okValue() }
        let r = rig()
        r.queue.append(QueuedTap(
            requestId: "t1", definitionId: "wd_1", kind: .change,
            body: TapBody.json(ChangeRequestBody(definitionId: "wd_1", store: "w", item: "g", requestId: "t1", operation: .add(1), day: nil)),
            day: nil, timeZone: nil, variant: nil, createdAt: now, sendingSince: nil, attempted: false
        ))
        let claimed = try XCTUnwrap(r.queue.claim(definitionId: "wd_1", now: now))
        let outcome = await r.sender.undoLastTap(definitionId: "wd_1", requestId: "t1", now: now.addingTimeInterval(2))
        XCTAssertEqual(outcome, .queued)
        XCTAssertTrue(TapStub.seen.isEmpty, "the undo does not overtake its tap")
        XCTAssertEqual(r.queue.entries().map(\.kind), [.change, .undo])

        // The original sender finishes: the tap is removed as sent, then the undo goes out.
        r.queue.finish(claimed, as: .sent)
        let report = await r.sender.flush(now: now.addingTimeInterval(3))
        XCTAssertEqual(TapStub.paths, ["/v1/device/undo"])
        XCTAssertEqual(report.sent, 1)

        // And when the tap is dropped instead, its undo goes with it.
        let r2 = rig()
        r2.queue.append(QueuedTap(
            requestId: "t2", definitionId: "wd_1", kind: .change, body: "{}", day: nil, timeZone: nil, variant: nil,
            createdAt: now, sendingSince: nil, attempted: false
        ))
        let c2 = try XCTUnwrap(r2.queue.claim(definitionId: "wd_1", now: now))
        _ = await r2.sender.undoLastTap(definitionId: "wd_1", requestId: "t2", now: now.addingTimeInterval(2))
        r2.queue.finish(c2, as: .dropped(counted: true))
        XCTAssertTrue(r2.queue.entries().isEmpty)
    }

    func testUndoOfASentTapCallsTheEndpointAndQueuesOffline() async throws {
        TapStub.install { _ in self.okValue() }
        let r = rig()
        _ = await add(r)
        let requestId = try XCTUnwrap(r.queue.lastTap(definitionId: "wd_1", now: now)?.requestId)

        TapStub.install { _ in .fail(.notConnectedToInternet) }
        let offline = await r.sender.undoLastTap(definitionId: "wd_1", requestId: requestId, now: now.addingTimeInterval(4))
        XCTAssertEqual(offline, .queued)
        XCTAssertEqual(r.queue.entries().map(\.kind), [.undo])
        XCTAssertEqual(r.queue.entries().first?.requestId, requestId)

        TapStub.install { _ in .status(200, #"{"value":2,"day":"2026-12-20"}"#) }
        let report = await r.sender.flush(now: now.addingTimeInterval(20))
        XCTAssertEqual(report.sent, 1)
        XCTAssertEqual(TapStub.paths, ["/v1/device/undo"])
    }

    func testAQueuedUndoRefusedLaterCountsAsCouldntSave() async throws {
        TapStub.install { _ in self.okValue() }
        let r = rig()
        _ = await add(r)
        let requestId = try XCTUnwrap(r.queue.lastTap(definitionId: "wd_1", now: now)?.requestId)
        TapStub.install { _ in .fail(.notConnectedToInternet) }
        _ = await r.sender.undoLastTap(definitionId: "wd_1", requestId: requestId, now: now.addingTimeInterval(4))

        TapStub.install { _ in .status(409, #"{"error":"changed_since"}"#) }
        let report = await r.sender.flush(now: now.addingTimeInterval(20))
        XCTAssertEqual(report.dropped, 1)
        XCTAssertTrue(r.queue.entries().isEmpty)
        XCTAssertEqual(r.queue.counts(definitionId: "wd_1").couldntSave, 1, "the user was told it would undo later: say it didn't")
    }

    func testUndoConflictsAreShownInPlainWords() async throws {
        for (code, words) in [("changed_since", "Can't undo, it changed since"), ("too_late", "Too late to undo")] {
            TapStub.install { _ in self.okValue() }
            let r = rig()
            _ = await add(r)
            let requestId = try XCTUnwrap(r.queue.lastTap(definitionId: "wd_1", now: now)?.requestId)
            TapStub.install { _ in .status(409, #"{"error":"\#(code)"}"#) }
            let outcome = await r.sender.undoLastTap(definitionId: "wd_1", requestId: requestId, now: now.addingTimeInterval(4))
            XCTAssertEqual(outcome, .failed(words))
            XCTAssertTrue(r.queue.entries().isEmpty, "a 409 drops the undo")
        }
    }

    func testUndoOnlyWorksForTheLatestTapWithinTheWindow() async throws {
        TapStub.install { _ in self.okValue() }
        let r = rig()
        _ = await add(r)
        let first = try XCTUnwrap(r.queue.lastTap(definitionId: "wd_1", now: now)?.requestId)
        _ = await add(r, at: now.addingTimeInterval(10))
        let stale = await r.sender.undoLastTap(definitionId: "wd_1", requestId: first, now: now.addingTimeInterval(11))
        XCTAssertEqual(stale, .nothingToUndo)
        let latest = try XCTUnwrap(r.queue.lastTap(definitionId: "wd_1", now: now.addingTimeInterval(11))?.requestId)
        let late = await r.sender.undoLastTap(definitionId: "wd_1", requestId: latest, now: now.addingTimeInterval(10 + 61))
        XCTAssertEqual(late, .nothingToUndo)
        XCTAssertEqual(TapStub.paths.filter { $0 == "/v1/device/undo" }.count, 0)
    }

    // MARK: Labels

    func testLabels() {
        XCTAssertEqual(TapWording.undoLabel, "Undo")
        XCTAssertEqual(TapWording.undoAccessibilityLabel, "Undo the last change")
        XCTAssertEqual(TapWording.notSyncedMark, "Not synced")
        XCTAssertEqual(TapWording.saved, "Saved")
        XCTAssertEqual(TapWording.savedOffline, "Saved on this phone. It will sync when you're back online")
        XCTAssertEqual(TapWording.undoChangedSince, "Can't undo, it changed since")
        XCTAssertEqual(TapWording.undoTooLate, "Too late to undo")
    }
}

extension TapSenderTests.Rig {
    /// Another sender over the same queue and stub session.
    func senderClient() -> @Sendable () -> APIClient? {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [TapStub.self]
        let session = URLSession(configuration: config)
        return { APIClient(baseURL: URL(string: "http://localhost:8787")!, token: "tok", session: session) }
    }
}

final class APIClientTapTests: XCTestCase {
    private func client() -> APIClient {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [TapStub.self]
        return APIClient(baseURL: URL(string: "http://localhost:8787")!, token: "tok", session: URLSession(configuration: config))
    }

    func testChangeAndCheckBodiesCarryDayAndRequestId() async throws {
        TapStub.install { _ in .status(200, #"{"value":1,"day":"2026-12-19"}"#) }
        _ = try await client().change(definitionId: "wd_1", store: "w", item: "g", requestId: "r1", operation: .add(1), day: "2026-12-18")
        XCTAssertEqual(TapStub.seen.last?.body["day"] as? String, "2026-12-18")
        XCTAssertEqual(TapStub.seen.last?.body["requestId"] as? String, "r1")
        _ = try await client().change(definitionId: "wd_1", store: "w", item: "g", requestId: "r2", operation: .add(1))
        XCTAssertNil(TapStub.seen.last?.body["day"], "no day without a cached zone")

        TapStub.install { _ in .status(200, #"{"done":true,"day":"2026-12-19"}"#) }
        _ = try await client().check(definitionId: "wd_1", list: "h", item: "i", done: true, requestId: "r3", day: "2026-12-18")
        XCTAssertEqual(TapStub.seen.last?.body["requestId"] as? String, "r3")
        XCTAssertEqual(TapStub.seen.last?.body["day"] as? String, "2026-12-18")
        _ = try await client().check(definitionId: "wd_1", list: "h", item: "i", done: false)
        XCTAssertNil(TapStub.seen.last?.body["requestId"])
        XCTAssertNil(TapStub.seen.last?.body["day"])
    }

    func testUndoDecodesBothShapes() async throws {
        TapStub.install { _ in .status(200, #"{"value":2,"day":"2026-12-19"}"#) }
        let v = try await client().undo(definitionId: "wd_1", requestId: "r1")
        XCTAssertEqual(v, UndoResult(value: .number(2), done: nil, day: "2026-12-19"))
        XCTAssertEqual(TapStub.seen.last?.path, "/v1/device/undo")
        XCTAssertEqual(TapStub.seen.last?.body["requestId"] as? String, "r1")
        TapStub.install { _ in .status(200, #"{"done":false,"day":"2026-12-19"}"#) }
        let c = try await client().undo(definitionId: "wd_1", requestId: "r1")
        XCTAssertEqual(c, UndoResult(value: nil, done: false, day: "2026-12-19"))
    }
}
