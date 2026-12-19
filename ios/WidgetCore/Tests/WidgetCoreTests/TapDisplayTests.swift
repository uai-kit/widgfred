import XCTest
@testable import WidgetCore

/// Which root a widget or a mini-app screen shows while taps wait in the queue (plan S5, S6).
final class TapDisplayTests: XCTestCase {
    let cached = Node.text(TextNode(text: "2"))
    let after = Node.text(TextNode(text: "3"))
    let now = ISODate.parse("2026-12-19T12:00:00Z")!

    func tap(_ id: String = "t1", day: String? = "2026-12-19", variant: String? = "v1", kind: TapKind = .change) -> QueuedTap {
        QueuedTap(
            requestId: id, definitionId: "wd_1", kind: kind, body: "{}", day: day, timeZone: "UTC", variant: variant,
            createdAt: now, sendingSince: nil, attempted: false
        )
    }

    func snapshot(day: String? = "2026-12-19", variants: [String: SnapshotVariant]? = nil) -> Snapshot {
        Snapshot(
            definitionId: "wd_1", version: 1, family: .systemSmall, generatedAt: "2026-12-19T10:00:00Z", hash: "h",
            root: cached, nextRefresh: "2026-12-19T11:00:00Z", day: day, timeZone: "UTC",
            variants: variants ?? ["v1": SnapshotVariant(root: after)]
        )
    }

    func testNothingQueuedShowsTheCachedRootWithNoMark() {
        let c = TapDisplay.choose(root: cached, variants: ["v1": SnapshotVariant(root: after)], day: "2026-12-19", pending: [])
        XCTAssertEqual(c.root, cached)
        XCTAssertEqual(c.mark, .none)
        XCTAssertNil(c.mark.text)
    }

    func testOneQueuedTapWithItsVariantOnTheSameDayShowsTheVariantAndNotSynced() {
        let c = TapDisplay.choose(for: snapshot(), pending: [tap()])
        XCTAssertEqual(c.root, after)
        XCTAssertEqual(c.mark, .notSynced)
        XCTAssertEqual(c.mark.text, "Not synced")
    }

    func testASnapshotFromTheDayBeforeTheTapShowsTheCachedRootAndTheCount() {
        // Offline across midnight: the cached snapshot is yesterday's, the tap was taken today.
        let c = TapDisplay.choose(for: snapshot(day: "2026-12-18"), pending: [tap(day: "2026-12-19")])
        XCTAssertEqual(c.root, cached)
        XCTAssertEqual(c.mark, .waiting(1))
        XCTAssertEqual(c.mark.text, "1 change waiting")
    }

    func testMoreThanOneQueuedTapShowsTheCachedRootAndTheCount() {
        let c = TapDisplay.choose(for: snapshot(), pending: [tap("t1"), tap("t2")])
        XCTAssertEqual(c.root, cached)
        XCTAssertEqual(c.mark, .waiting(2))
        XCTAssertEqual(c.mark.text, "2 changes waiting")
    }

    func testNoVariantOrAMissingVariantRootShowsTheCachedRootAndTheCount() {
        XCTAssertEqual(TapDisplay.choose(for: snapshot(), pending: [tap(variant: nil)]).mark, .waiting(1))
        XCTAssertEqual(TapDisplay.choose(for: snapshot(), pending: [tap(variant: "other")]).mark, .waiting(1))
        XCTAssertEqual(TapDisplay.choose(for: snapshot(variants: [:]), pending: [tap()]).root, cached)
    }

    func testWithoutADayOnEitherSideTheVariantIsNotTrusted() {
        XCTAssertEqual(TapDisplay.choose(for: snapshot(day: nil), pending: [tap()]).mark, .waiting(1))
        XCTAssertEqual(TapDisplay.choose(for: snapshot(), pending: [tap(day: nil)]).mark, .waiting(1))
    }

    func testAQueuedUndoCountsAsAWaitingChange() {
        let c = TapDisplay.choose(for: snapshot(), pending: [tap("t1"), tap("t1", kind: .undo)])
        XCTAssertEqual(c.root, cached)
        XCTAssertEqual(c.mark, .waiting(2))
        let alone = TapDisplay.choose(for: snapshot(), pending: [tap("t1", variant: nil, kind: .undo)])
        XCTAssertEqual(alone.mark, .waiting(1))
    }

    func testScreensUseTheSameChoiceWithTheirLoadedSnapshot() {
        let screen = ScreenSnapshot(
            definitionId: "wd_1", version: 1, screen: "home", generatedAt: "x", hash: "h", root: cached,
            day: "2026-12-19", timeZone: "UTC", variants: ["v1": SnapshotVariant(root: after)]
        )
        let one = TapDisplay.choose(for: screen, pending: [tap()])
        XCTAssertEqual(one.root, after)
        XCTAssertEqual(one.mark, .notSynced)

        let nextDay = TapDisplay.choose(for: screen, pending: [tap(day: "2026-12-20")])
        XCTAssertEqual(nextDay.root, cached)
        XCTAssertEqual(nextDay.mark, .waiting(1))

        let two = TapDisplay.choose(for: screen, pending: [tap("a"), tap("b")])
        XCTAssertEqual(two.root, cached)
        XCTAssertEqual(two.mark, .waiting(2))
    }

    func testQueueDisplayReadsThePendingTapsOfTheDefinition() {
        let q = TapQueue(directory: FileManager.default.temporaryDirectory.appendingPathComponent("widgfred-taps-\(UUID().uuidString)"))
        XCTAssertEqual(q.display(for: snapshot()).mark, .none)
        q.append(tap())
        XCTAssertEqual(q.display(for: snapshot()).root, after)
        var other = tap("o")
        other.definitionId = "wd_2"
        q.append(other)
        XCTAssertEqual(q.display(for: snapshot()).mark, .notSynced, "taps of other definitions don't count")
        q.append(tap("t2"))
        XCTAssertEqual(q.display(for: snapshot()).mark, .waiting(2))
    }
}
