import XCTest
@testable import WidgetCore

/// The tap queue in the App Group: order, claims, expiry, undo planning, counts (plan S5, S6).
final class TapQueueTests: XCTestCase {
    let now = ISODate.parse("2026-12-19T12:00:00Z")!

    func makeQueue() -> TapQueue {
        TapQueue(directory: FileManager.default.temporaryDirectory.appendingPathComponent("widgfred-taps-\(UUID().uuidString)"))
    }

    func tap(
        _ id: String, def: String = "wd_1", kind: TapKind = .change, day: String? = "2026-12-19", zone: String? = "UTC",
        variant: String? = nil, createdAt: Date? = nil, attempted: Bool = false, sendingSince: Date? = nil
    ) -> QueuedTap {
        QueuedTap(
            requestId: id, definitionId: def, kind: kind, body: #"{"requestId":"\#(id)"}"#, day: day, timeZone: zone,
            variant: variant, createdAt: createdAt ?? now, sendingSince: sendingSince, attempted: attempted
        )
    }

    // MARK: Order and sharing

    func testAppendKeepsTapOrderAndIsSharedBetweenInstances() {
        let a = makeQueue()
        let b = TapQueue(directory: a.directory)
        a.append(tap("t1"))
        b.append(tap("t2"))
        a.append(tap("t3", def: "wd_2"))
        XCTAssertEqual(a.entries().map(\.requestId), ["t1", "t2", "t3"])
        XCTAssertEqual(b.pending(definitionId: "wd_1").map(\.requestId), ["t1", "t2"])
        XCTAssertEqual(b.pendingDefinitionIds(), ["wd_1", "wd_2"])
    }

    // MARK: Review fixes (round 1)

    func testADroppedTapLosesItsUndo() {
        let q = makeQueue()
        q.append(tap("t1"))
        let claimed = q.claim(definitionId: "wd_1", now: now)!
        q.finish(claimed, as: .dropped(counted: false))
        XCTAssertNil(q.lastTap(definitionId: "wd_1", now: now), "the server refused it: nothing to undo")
    }

    func testAnExpiredTapLosesItsUndo() {
        let q = makeQueue()
        q.append(tap("t1", day: "2026-12-17", createdAt: now))
        q.expire(now: now)
        XCTAssertNil(q.lastTap(definitionId: "wd_1", now: now))
    }

    func testADroppedOlderTapKeepsTheUndoOfANewerOne() {
        let q = makeQueue()
        q.append(tap("t1"))
        q.append(tap("t2"))
        let claimed = q.claim(definitionId: "wd_1", now: now)!
        q.finish(claimed, as: .dropped(counted: true))
        XCTAssertEqual(q.lastTap(definitionId: "wd_1", now: now)?.requestId, "t2")
    }

    func testAnUnreadableQueueFileIsKeptAsideNotOverwritten() throws {
        let q = makeQueue()
        try FileManager.default.createDirectory(at: q.directory, withIntermediateDirectories: true)
        let file = q.directory.appendingPathComponent("taps.json")
        try Data("{ not json".utf8).write(to: file)
        XCTAssertTrue(q.append(tap("t1")))
        XCTAssertEqual(q.entries().map(\.requestId), ["t1"])
        let aside = try FileManager.default.contentsOfDirectory(atPath: q.directory.path).filter { $0.hasPrefix("taps.unreadable-") }
        XCTAssertEqual(aside.count, 1, "the unreadable file is kept for Diagnostics, not lost")
    }

    func testAppendReportsAFailedWrite() throws {
        // The queue directory is a file, so nothing can be written there.
        let blocker = FileManager.default.temporaryDirectory.appendingPathComponent("widgfred-taps-blocked-\(UUID().uuidString)")
        try Data().write(to: blocker)
        let q = TapQueue(directory: blocker)
        XCTAssertFalse(q.append(tap("t1")))
        XCTAssertTrue(q.entries().isEmpty)
    }

    func testAnUndoThatCanNotBeSavedSaysSo() throws {
        let q = makeQueue()
        q.append(tap("t1"))
        let fm = FileManager.default
        try fm.setAttributes([.posixPermissions: 0o555], ofItemAtPath: q.directory.path)
        defer { try? fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: q.directory.path) }
        XCTAssertEqual(q.planUndo(definitionId: "wd_1", requestId: "t1", now: now, day: nil, timeZone: nil), .notSaved)
        XCTAssertEqual(q.entries().map(\.requestId), ["t1"], "still queued: it will be sent")
    }

    func testAnExpiredQueuedUndoCountsAsCouldntSave() {
        let q = makeQueue()
        q.append(tap("t1", day: "2026-12-19", createdAt: now, attempted: true))
        _ = q.planUndo(definitionId: "wd_1", requestId: "t1", now: now, day: nil, timeZone: nil)
        XCTAssertEqual(q.entries().map(\.kind), [.undo])
        q.expire(now: now.addingTimeInterval(TapQueue.maxAge + 60))
        XCTAssertTrue(q.entries().isEmpty)
        XCTAssertEqual(q.counts(definitionId: "wd_1").couldntSave, 1)
    }

    func testConcurrentWritersLoseNothing() {
        let dir = makeQueue().directory
        let created = now
        DispatchQueue.concurrentPerform(iterations: 60) { i in
            // A fresh instance per writer, like the app and the extension.
            TapQueue(directory: dir).append(QueuedTap(
                requestId: "t\(i)", definitionId: "wd_\(i % 3)", kind: .change, body: "{}", day: nil, timeZone: nil,
                variant: nil, createdAt: created, sendingSince: nil, attempted: false
            ))
        }
        let entries = TapQueue(directory: dir).entries()
        XCTAssertEqual(entries.count, 60)
        XCTAssertEqual(Set(entries.map(\.requestId)).count, 60)
    }

    func testAppendSetsTheLastTapOfTheDefinitionAndANewTapReplacesIt() {
        let q = makeQueue()
        q.append(tap("t1", createdAt: now))
        XCTAssertEqual(q.lastTap(definitionId: "wd_1", now: now), LastTap(definitionId: "wd_1", requestId: "t1", at: now))
        let later = now.addingTimeInterval(30)
        q.append(tap("t2", createdAt: later))
        XCTAssertEqual(q.lastTap(definitionId: "wd_1", now: later)?.requestId, "t2")
        XCTAssertNil(q.lastTap(definitionId: "wd_2", now: later))
        q.append(tap("u", kind: .undo, createdAt: later))
        XCTAssertEqual(q.lastTap(definitionId: "wd_1", now: later)?.requestId, "t2", "an undo entry is not a tap")
    }

    func testLastTapIsOnlyUndoableForSixtySeconds() {
        let q = makeQueue()
        q.append(tap("t1", createdAt: now))
        XCTAssertNotNil(q.lastTap(definitionId: "wd_1", now: now.addingTimeInterval(59)))
        XCTAssertNil(q.lastTap(definitionId: "wd_1", now: now.addingTimeInterval(60)))
        XCTAssertEqual(LastTap.window, 60)
    }

    // MARK: Claiming

    func testClaimMarksSendingAndAttemptedAndOnlyTheOldestOfADefinitionIsClaimable() throws {
        let q = makeQueue()
        q.append(tap("t1"))
        q.append(tap("t2"))
        q.append(tap("o1", def: "wd_2"))
        let first = try XCTUnwrap(q.claim(definitionId: "wd_1", now: now))
        XCTAssertEqual(first.requestId, "t1")
        XCTAssertEqual(first.sendingSince, now)
        XCTAssertTrue(first.attempted)
        XCTAssertEqual(q.entries().first?.sendingSince, now)
        XCTAssertNil(q.claim(definitionId: "wd_1", now: now), "a live claim blocks the whole definition, t2 included")
        XCTAssertEqual(try XCTUnwrap(q.claim(definitionId: "wd_2", now: now)).requestId, "o1", "other definitions are independent")
    }

    func testAnAbandonedClaimCanBeClaimedAgainBeforeAnythingNewer() throws {
        let q = makeQueue()
        q.append(tap("t1"))
        q.append(tap("t2"))
        _ = q.claim(definitionId: "wd_1", now: now)
        XCTAssertNil(q.claim(definitionId: "wd_1", now: now.addingTimeInterval(59)))
        let again = try XCTUnwrap(q.claim(definitionId: "wd_1", now: now.addingTimeInterval(60)))
        XCTAssertEqual(again.requestId, "t1")
        XCTAssertEqual(again.sendingSince, now.addingTimeInterval(60))
    }

    func testFinishSentRemovesAndRetryKeepsAttemptedButClearsTheClaim() throws {
        let q = makeQueue()
        q.append(tap("t1"))
        q.append(tap("t2"))
        let c1 = try XCTUnwrap(q.claim(definitionId: "wd_1", now: now))
        q.finish(c1, as: .retry)
        var e = q.entries()
        XCTAssertNil(e[0].sendingSince)
        XCTAssertTrue(e[0].attempted)
        XCTAssertFalse(e[1].attempted)

        let c2 = try XCTUnwrap(q.claim(definitionId: "wd_1", now: now))
        XCTAssertEqual(c2.requestId, "t1", "a failed tap stays first")
        q.finish(c2, as: .sent)
        e = q.entries()
        XCTAssertEqual(e.map(\.requestId), ["t2"])
        XCTAssertEqual(q.counts(definitionId: "wd_1"), PendingCounts(waiting: 1, couldntSave: 0))
    }

    func testAStaleSenderCannotReleaseANewerClaim() throws {
        let q = makeQueue()
        q.append(tap("t1"))
        let slow = try XCTUnwrap(q.claim(definitionId: "wd_1", now: now))
        let later = now.addingTimeInterval(90)
        let fast = try XCTUnwrap(q.claim(definitionId: "wd_1", now: later))
        q.finish(slow, as: .retry)
        XCTAssertEqual(q.entries().first?.sendingSince, later, "the newer claim is untouched")
        q.finish(fast, as: .sent)
        XCTAssertTrue(q.entries().isEmpty)
        // Sending twice is safe, so a late "sent" from the slow sender is a no-op.
        q.finish(slow, as: .sent)
        XCTAssertTrue(q.entries().isEmpty)
    }

    func testDroppingATapDropsItsUndoButSendingItKeepsTheUndoNext() throws {
        let q = makeQueue()
        q.append(tap("t1"))
        let claimed = try XCTUnwrap(q.claim(definitionId: "wd_1", now: now))
        XCTAssertEqual(q.planUndo(definitionId: "wd_1", requestId: "t1", now: now, day: nil, timeZone: nil), .behindClaim)
        XCTAssertEqual(q.entries().map(\.kind), [.change, .undo])
        XCTAssertNil(q.claim(definitionId: "wd_1", now: now), "the undo waits for its tap")

        q.finish(claimed, as: .sent)
        XCTAssertEqual(q.entries().map(\.kind), [.undo])
        XCTAssertEqual(q.claim(definitionId: "wd_1", now: now)?.kind, .undo)

        let q2 = makeQueue()
        q2.append(tap("t1"))
        q2.append(tap("t2", def: "wd_2"))
        let c = try XCTUnwrap(q2.claim(definitionId: "wd_1", now: now))
        _ = q2.planUndo(definitionId: "wd_1", requestId: "t1", now: now, day: nil, timeZone: nil)
        q2.finish(c, as: .dropped(counted: true))
        XCTAssertEqual(q2.entries().map(\.requestId), ["t2"], "the undo goes with its dropped tap")
        XCTAssertEqual(q2.counts(definitionId: "wd_1"), PendingCounts(waiting: 0, couldntSave: 1))
    }

    // MARK: Expiry

    func testExpiryUsesTheSnapshotZoneNotTheServersOrThePhones() {
        let q = makeQueue()
        // 2026-12-19T16:00Z is Dec 20, 01:00 in Tokyo: yesterday there is Dec 19, so Dec 18 is too old.
        let t = ISODate.parse("2026-12-19T16:00:00Z")!
        let recent = t.addingTimeInterval(-3600)
        q.append(tap("tokyo", day: "2026-12-18", zone: "Asia/Tokyo", createdAt: recent))
        q.append(tap("utc", day: "2026-12-18", zone: "UTC", createdAt: recent))
        q.append(tap("tokyo-ok", day: "2026-12-19", zone: "Asia/Tokyo", createdAt: recent))
        let dropped = q.expire(now: t)
        XCTAssertEqual(dropped.map(\.requestId), ["tokyo"])
        XCTAssertEqual(q.entries().map(\.requestId), ["utc", "tokyo-ok"])
        XCTAssertEqual(q.counts(definitionId: "wd_1").couldntSave, 1)
    }

    func testExpiryDropsTapsOlderThan23HoursAndKeepsYoungerOnes() {
        let q = makeQueue()
        q.append(tap("old", createdAt: now.addingTimeInterval(-23 * 3600 - 1)))
        q.append(tap("edge", createdAt: now.addingTimeInterval(-23 * 3600)))
        q.append(tap("nodayold", day: nil, zone: nil, createdAt: now.addingTimeInterval(-24 * 3600)))
        q.append(tap("nodayyoung", day: nil, zone: nil, createdAt: now.addingTimeInterval(-3600)))
        XCTAssertEqual(q.expire(now: now).map(\.requestId), ["old", "nodayold"])
        XCTAssertEqual(q.entries().map(\.requestId), ["edge", "nodayyoung"])
        XCTAssertEqual(q.counts(definitionId: "wd_1").couldntSave, 2)
    }

    func testExpiryLeavesLiveClaimsAndTakesTheUndoOfAnExpiredTapWithIt() throws {
        let q = makeQueue()
        let old = now.addingTimeInterval(-25 * 3600)
        q.append(tap("live", createdAt: old))
        _ = q.claim(definitionId: "wd_1", now: now)
        XCTAssertTrue(q.expire(now: now).isEmpty)
        XCTAssertEqual(q.entries().count, 1)

        let q2 = makeQueue()
        q2.append(tap("t1", createdAt: old, attempted: true))
        _ = q2.planUndo(definitionId: "wd_1", requestId: "t1", now: old, day: nil, timeZone: nil)
        XCTAssertEqual(q2.entries().map(\.kind), [.undo])
        q2.append(tap("t2", createdAt: old))
        q2.expire(now: now)
        XCTAssertTrue(q2.entries().isEmpty)
        XCTAssertEqual(q2.counts(definitionId: "wd_1").couldntSave, 2, "t2 was lost, and so was the undo of t1 (review round 2)")
    }

    // MARK: Undo planning

    func testUndoOfANeverAttemptedTapRemovesIt() {
        let q = makeQueue()
        q.append(tap("t1"))
        XCTAssertEqual(q.planUndo(definitionId: "wd_1", requestId: "t1", now: now, day: nil, timeZone: nil), .removed)
        XCTAssertTrue(q.entries().isEmpty)
        XCTAssertNil(q.lastTap(definitionId: "wd_1", now: now), "no undo chain")
    }

    func testUndoOfAnAttemptedUnclaimedTapReplacesItWithAServerUndo() throws {
        let q = makeQueue()
        q.append(tap("t0", def: "wd_2"))
        q.append(tap("t1", day: "2026-12-19", zone: "Asia/Tokyo", attempted: true))
        q.append(tap("t2"))
        XCTAssertEqual(q.planUndo(definitionId: "wd_1", requestId: "t1", now: now, day: nil, timeZone: nil), .replaced)
        let e = q.entries()
        XCTAssertEqual(e.map(\.requestId), ["t0", "t1", "t2"], "same place in the order")
        XCTAssertEqual(e[1].kind, .undo)
        XCTAssertTrue(e[1].attempted, "a 404 for it means the tap never arrived")
        XCTAssertEqual(e[1].day, "2026-12-19")
        XCTAssertEqual(e[1].timeZone, "Asia/Tokyo")
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(e[1].body.utf8)) as? [String: String])
        XCTAssertEqual(body, ["definitionId": "wd_1", "requestId": "t1"])
        XCTAssertNil(e[1].variant)
    }

    func testAnAbandonedClaimCountsAsUnclaimedForUndo() {
        let q = makeQueue()
        q.append(tap("t1"))
        _ = q.claim(definitionId: "wd_1", now: now)
        XCTAssertEqual(q.planUndo(definitionId: "wd_1", requestId: "t1", now: now.addingTimeInterval(61), day: nil, timeZone: nil), .replaced)
    }

    func testUndoOfAClaimedTapGoesRightBehindIt() {
        let q = makeQueue()
        q.append(tap("t1"))
        q.append(tap("t2"))
        _ = q.claim(definitionId: "wd_1", now: now)
        XCTAssertEqual(q.planUndo(definitionId: "wd_1", requestId: "t1", now: now, day: nil, timeZone: nil), .behindClaim)
        XCTAssertEqual(q.entries().map { "\($0.requestId):\($0.kind.rawValue)" }, ["t1:change", "t1:undo", "t2:change"])
    }

    func testUndoOfASentTapIsAppendedAsAServerUndo() throws {
        let q = makeQueue()
        q.append(tap("other", def: "wd_2"))
        XCTAssertEqual(q.planUndo(definitionId: "wd_1", requestId: "gone", now: now, day: "2026-12-19", timeZone: "UTC"), .send)
        let e = try XCTUnwrap(q.entries().last)
        XCTAssertEqual(e.kind, .undo)
        XCTAssertEqual(e.requestId, "gone")
        XCTAssertFalse(e.attempted)
        XCTAssertEqual(e.day, "2026-12-19")
        XCTAssertEqual(e.createdAt, now)
    }

    // MARK: Counts

    func testCountsAndAcknowledge() {
        let q = makeQueue()
        q.append(tap("t1"))
        q.append(tap("t2", def: "wd_2"))
        q.append(tap("t3", createdAt: now.addingTimeInterval(-24 * 3600)))
        q.expire(now: now)
        XCTAssertEqual(q.counts(definitionId: "wd_1"), PendingCounts(waiting: 1, couldntSave: 1))
        XCTAssertEqual(q.counts(definitionId: "wd_2"), PendingCounts(waiting: 1, couldntSave: 0))
        XCTAssertEqual(q.totals(), PendingCounts(waiting: 2, couldntSave: 1))
        q.acknowledgeCouldntSave(definitionId: "wd_1")
        XCTAssertEqual(q.counts(definitionId: "wd_1"), PendingCounts(waiting: 1, couldntSave: 0))
    }

    func testCountWording() {
        XCTAssertNil(PendingCounts(waiting: 0, couldntSave: 0).waitingText)
        XCTAssertNil(PendingCounts(waiting: 0, couldntSave: 0).couldntSaveText)
        XCTAssertEqual(PendingCounts(waiting: 1, couldntSave: 1).waitingText, "1 change waiting to sync")
        XCTAssertEqual(PendingCounts(waiting: 3, couldntSave: 2).waitingText, "3 changes waiting to sync")
        XCTAssertEqual(PendingCounts(waiting: 3, couldntSave: 2).couldntSaveText, "2 couldn't be saved")
        XCTAssertEqual(PendingCounts(waiting: 3, couldntSave: 1).couldntSaveText, "1 couldn't be saved")
    }

    func testWipeForgetsEverything() {
        let q = makeQueue()
        q.append(tap("t1"))
        q.wipe()
        XCTAssertTrue(q.entries().isEmpty)
        XCTAssertNil(q.lastTap(definitionId: "wd_1", now: now))
        XCTAssertEqual(q.totals(), PendingCounts(waiting: 0, couldntSave: 0))
    }

    func testSessionWipeAlsoWipesTheQueue() {
        let q = makeQueue()
        q.append(tap("t1"))
        let cache = SnapshotCache(directory: FileManager.default.temporaryDirectory.appendingPathComponent("widgfred-test-\(UUID().uuidString)"))
        Session.wipeLocalData(
            credentials: CredentialStore(storage: InMemorySecretStorage()), cache: cache,
            state: SharedState(suiteName: "widgfred-test-\(UUID().uuidString)"),
            preferences: AppPreferences(suiteName: "widgfred-test-\(UUID().uuidString)"), taps: q
        )
        XCTAssertTrue(q.entries().isEmpty)
    }

    func testEntriesRoundTripThroughTheFile() throws {
        let q = makeQueue()
        let t = QueuedTap(
            requestId: "r", definitionId: "wd_1", kind: .check, body: "{}", day: "2026-12-19", timeZone: "UTC",
            variant: "0123456789ab", createdAt: now, sendingSince: nil, attempted: true
        )
        q.append(t)
        XCTAssertEqual(TapQueue(directory: q.directory).entries(), [t])
    }
}
