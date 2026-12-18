import XCTest
@testable import WidgetCore

final class FreshnessTests: XCTestCase {
    private func snapshot(generated: String, next: String) -> Snapshot {
        var s = PlaceholderSnapshot.make(family: .systemSmall)
        s.generatedAt = generated
        s.nextRefresh = next
        return s
    }

    private let t0 = ISODate.parse("2026-12-18T10:00:00.000Z")!

    func testFreshSnapshotUsesNextRefresh() {
        let s = snapshot(generated: "2026-12-18T09:30:00.000Z", next: "2026-12-18T10:30:00.000Z")
        let plan = Freshness.plan(snapshot: s, confirmedAt: t0, now: t0)
        XCTAssertFalse(plan.isStaleNow)
        XCTAssertEqual(plan.reloadAt, ISODate.parse("2026-12-18T10:30:00.000Z"))
        XCTAssertEqual(plan.staleAt, t0.addingTimeInterval(3600))
    }

    func testUnchangedSnapshotWithPastNextRefreshReloadsAfterInterval() {
        let s = snapshot(generated: "2026-12-17T09:00:00.000Z", next: "2026-12-17T10:00:00.000Z")
        let plan = Freshness.plan(snapshot: s, confirmedAt: t0, now: t0)
        XCTAssertFalse(plan.isStaleNow, "a 304 just confirmed it")
        XCTAssertEqual(plan.reloadAt, t0.addingTimeInterval(3600))
    }

    func testOldConfirmationIsStale() {
        let s = snapshot(generated: "2026-12-18T09:30:00.000Z", next: "2026-12-18T10:30:00.000Z")
        let plan = Freshness.plan(snapshot: s, confirmedAt: t0, now: t0.addingTimeInterval(3 * 3600))
        XCTAssertTrue(plan.isStaleNow)
        XCTAssertNil(plan.staleAt)
    }

    func testShortIntervalsAreClamped() {
        let s = snapshot(generated: "2026-12-18T10:00:00.000Z", next: "2026-12-18T10:01:00.000Z")
        let plan = Freshness.plan(snapshot: s, confirmedAt: t0, now: t0)
        XCTAssertEqual(plan.reloadAt, t0.addingTimeInterval(15 * 60))
    }
}
