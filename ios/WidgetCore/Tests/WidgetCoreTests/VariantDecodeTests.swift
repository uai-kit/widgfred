import XCTest
@testable import WidgetCore

/// Offline taps: `variant`, `variants`, `day` and `timeZone` on snapshots, and `detail.undo` on activity (plan S1, S4).
final class VariantDecodeTests: XCTestCase {
    private func text(_ s: String) -> String { #"{"type":"Text","text":"\#(s)"}"# }

    private func snapshotJSON(extra: String = "") -> String {
        """
        {"schemaVersion":1,"definitionId":"wd_1","version":2,"family":"systemSmall","generatedAt":"2026-12-19T10:00:00Z",
         "hash":"h","nextRefresh":"2026-12-19T11:00:00Z",
         "root":{"type":"Text","text":"2","change":{"store":"water","item":"glasses","op":"add","add":1,"variant":"a1b2c3d4e5f6"}}\(extra)}
        """
    }

    func testSnapshotDecodesDayTimeZoneAndVariants() throws {
        let json = snapshotJSON(extra: #","day":"2026-12-19","timeZone":"Europe/Madrid","variants":{"a1b2c3d4e5f6":{"root":\#(text("3"))}}"#)
        let s = try JSONDecoder().decode(Snapshot.self, from: Data(json.utf8))
        XCTAssertEqual(s.day, "2026-12-19")
        XCTAssertEqual(s.timeZone, "Europe/Madrid")
        XCTAssertEqual(s.variants?["a1b2c3d4e5f6"]?.root, .text(TextNode(text: "3")))
        XCTAssertEqual(s.root.common?.change?.variant, "a1b2c3d4e5f6")

        let again = try JSONDecoder().decode(Snapshot.self, from: JSONEncoder().encode(s))
        XCTAssertEqual(again, s)
    }

    func testOlderSnapshotsWithoutTheNewFieldsStillDecode() throws {
        let s = try JSONDecoder().decode(Snapshot.self, from: Data(snapshotJSON().utf8))
        XCTAssertNil(s.day)
        XCTAssertNil(s.timeZone)
        XCTAssertNil(s.variants)
    }

    func testMalformedVariantsAreDroppedWithoutFailingTheSnapshot() throws {
        let broken = snapshotJSON(extra: #","day":7,"timeZone":3,"variants":"nope""#)
        let s = try JSONDecoder().decode(Snapshot.self, from: Data(broken.utf8))
        XCTAssertNil(s.day)
        XCTAssertNil(s.timeZone)
        XCTAssertNil(s.variants)

        let oneBad = snapshotJSON(extra: #","variants":{"good":{"root":\#(text("3"))},"bad":{"root":5}}"#)
        let t = try JSONDecoder().decode(Snapshot.self, from: Data(oneBad.utf8))
        XCTAssertEqual(Set(t.variants?.keys.map { $0 } ?? []), ["good"])
    }

    func testScreenSnapshotDecodesDayTimeZoneAndVariants() throws {
        let json = """
        {"schemaVersion":1,"definitionId":"wd_1","version":2,"screen":"home","generatedAt":"2026-12-19T10:00:00Z","hash":"h",
         "root":\(text("2")),"day":"2026-12-19","timeZone":"Asia/Tokyo","variants":{"k":{"root":\(text("3"))}}}
        """
        let s = try JSONDecoder().decode(ScreenSnapshot.self, from: Data(json.utf8))
        XCTAssertEqual(s.day, "2026-12-19")
        XCTAssertEqual(s.timeZone, "Asia/Tokyo")
        XCTAssertEqual(s.variants?["k"]?.root, .text(TextNode(text: "3")))
        XCTAssertEqual(try JSONDecoder().decode(ScreenSnapshot.self, from: JSONEncoder().encode(s)), s)

        let old = #"{"schemaVersion":1,"definitionId":"wd_1","version":2,"screen":"home","generatedAt":"x","hash":"h","root":{"type":"Spacer"}}"#
        let o = try JSONDecoder().decode(ScreenSnapshot.self, from: Data(old.utf8))
        XCTAssertNil(o.day)
        XCTAssertNil(o.variants)
    }

    func testCheckActionVariant() throws {
        let c = try JSONDecoder().decode(CheckAction.self, from: Data(#"{"list":"h","item":"read","done":false,"variant":"0123456789ab"}"#.utf8))
        XCTAssertEqual(c.variant, "0123456789ab")
        XCTAssertEqual(try JSONDecoder().decode(CheckAction.self, from: JSONEncoder().encode(c)), c)
        let old = try JSONDecoder().decode(CheckAction.self, from: Data(#"{"list":"h","item":"read"}"#.utf8))
        XCTAssertNil(old.variant)
        let bad = try JSONDecoder().decode(CheckAction.self, from: Data(#"{"list":"h","item":"read","variant":4}"#.utf8))
        XCTAssertNil(bad.variant)
    }

    func testActivityUndoFlag() throws {
        let json = """
        [{"at":"2026-12-19T10:00:00Z","type":"value.set","thisDevice":true,
          "detail":{"store":"water","item":"glasses","itemName":"Glasses","kind":"count","value":2,"day":"2026-12-19","today":true,"undo":true}},
         {"at":"2026-12-19T10:00:00Z","type":"check.set","detail":{"list":"h","item":"read","itemName":"Read","done":false,"undo":true}},
         {"at":"2026-12-19T10:00:00Z","type":"check.set","detail":{"list":"h","item":"read","itemName":"Read","done":true}},
         {"at":"2026-12-19T10:00:00Z","type":"check.set","detail":{"list":"h","item":"read","itemName":"Read","done":true,"undo":"yes"}}]
        """
        let events = try JSONDecoder().decode(ActivityList.self, from: Data(json.utf8)).events
        XCTAssertEqual(events.map(\.undone), [true, true, false, false])
        XCTAssertEqual(events[0].text, "Glasses: 2 today (undone)")
        XCTAssertEqual(events[1].text, "Unchecked Read (undone)")
        XCTAssertEqual(events[2].text, "Checked off Read")
    }

    func testUndoneWordingOnOtherValueKinds() {
        func text(_ kind: ActivityEvent.Kind) -> String {
            ActivityEvent(at: "2026-12-19T10:00:00Z", kind: kind, thisDevice: true, undone: true).text
        }
        XCTAssertEqual(text(.valueSet(store: "m", item: "m", itemName: "Mood", kind: .choice, value: nil, optionLabel: nil, day: "2026-12-19")), "Mood: cleared (undone)")
        XCTAssertEqual(text(.valueSet(store: "m", item: "m", itemName: "Mood", kind: .choice, value: .string("good"), optionLabel: "Good", day: "2026-12-19")), "Mood: Good (undone)")
        XCTAssertEqual(text(.screenOpened(screen: "home")), "Opened Home", "other events never say undone")
    }
}
