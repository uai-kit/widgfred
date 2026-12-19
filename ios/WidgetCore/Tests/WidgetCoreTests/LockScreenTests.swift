import SwiftUI
import XCTest
@testable import WidgetCore

/// Lock Screen (accessory) families: decoding, wording, frames, messages, backdrop and mark rules.
final class LockScreenTests: XCTestCase {
    private let accessory: [Family] = [.accessoryCircular, .accessoryRectangular, .accessoryInline]

    // MARK: Family

    func testFamilyDecodesAccessoryValuesAndDropsUnknown() throws {
        for raw in ["accessoryCircular", "accessoryRectangular", "accessoryInline"] {
            XCTAssertEqual(try JSONDecoder().decode(Family.self, from: Data("\"\(raw)\"".utf8)).rawValue, raw)
        }
        XCTAssertNil(Family(rawValue: "accessoryX"))
        XCTAssertEqual(Family.allCases.count, 6)
        let json = #"[{"id":"wd_1","name":"Water","version":1,"families":["systemSmall","accessoryRectangular","accessoryInline","accessoryX"]}]"#
        let list = try JSONDecoder().decode([DefinitionSummary].self, from: Data(json.utf8))
        XCTAssertEqual(list.first?.families, [.systemSmall, .accessoryRectangular, .accessoryInline])
    }

    func testSizeNames() {
        XCTAssertEqual(Family.accessoryCircular.sizeName, "Lock Screen: round")
        XCTAssertEqual(Family.accessoryRectangular.sizeName, "Lock Screen: rectangle")
        XCTAssertEqual(Family.accessoryInline.sizeName, "Lock Screen: one line")
        XCTAssertEqual(Family.systemSmall.sizeName, "small")
    }

    func testReferenceSizesMirrorTheSchema() {
        XCTAssertEqual(Family.accessoryCircular.referenceSize.width, 72)
        XCTAssertEqual(Family.accessoryCircular.referenceSize.height, 72)
        XCTAssertEqual(Family.accessoryRectangular.referenceSize.width, 160)
        XCTAssertEqual(Family.accessoryRectangular.referenceSize.height, 72)
        XCTAssertEqual(Family.accessoryInline.referenceSize.width, 234)
        XCTAssertEqual(Family.accessoryInline.referenceSize.height, 26)
        XCTAssertEqual(Family.systemSmall.referenceSize.width, 158)
    }

    func testFamilyFrames() {
        XCTAssertEqual(Family.accessoryCircular.frame, FamilyFrame(margin: 0, shape: .circle))
        XCTAssertEqual(Family.accessoryRectangular.frame, FamilyFrame(margin: 0, shape: .roundedRectangle(cornerRadius: 12)))
        XCTAssertEqual(Family.accessoryInline.frame, FamilyFrame(margin: 0, shape: .none))
        for family in [Family.systemSmall, .systemMedium, .systemLarge] {
            XCTAssertEqual(family.frame, FamilyFrame(margin: 16, shape: .roundedRectangle(cornerRadius: 22)))
        }
        XCTAssertEqual(widgetContentMargin, 16)
        XCTAssertEqual(widgetCornerRadius, 22)
    }

    func testWidgetFamilyNameMapping() {
        XCTAssertEqual(Family(widgetFamilyName: "systemSmall"), .systemSmall)
        XCTAssertEqual(Family(widgetFamilyName: "systemMedium"), .systemMedium)
        XCTAssertEqual(Family(widgetFamilyName: "systemLarge"), .systemLarge)
        XCTAssertEqual(Family(widgetFamilyName: "accessoryCircular"), .accessoryCircular)
        XCTAssertEqual(Family(widgetFamilyName: "accessoryRectangular"), .accessoryRectangular)
        XCTAssertEqual(Family(widgetFamilyName: "accessoryInline"), .accessoryInline)
        XCTAssertNil(Family(widgetFamilyName: "systemExtraLarge"))
        XCTAssertNil(Family(widgetFamilyName: "accessoryCorner"))
    }

    // MARK: Snapshot

    private func snapshotJSON(_ extra: String) -> Data {
        let json = """
        {"schemaVersion":1,"definitionId":"wd_1","version":1,"family":"accessoryCircular",
         "generatedAt":"2026-12-19T10:00:00.000Z","hash":"h","nextRefresh":"2026-12-19T11:00:00.000Z",
         \(extra)"root":{"type":"Text","text":"3"}}
        """
        return Data(json.utf8)
    }

    func testSnapshotDecodesLockScreenBackground() throws {
        let on = try JSONDecoder().decode(Snapshot.self, from: snapshotJSON(#""lockScreenBackground":true,"#))
        XCTAssertEqual(on.lockScreenBackground, true)
        XCTAssertTrue(on.drawsLockScreenBackground)
        let off = try JSONDecoder().decode(Snapshot.self, from: snapshotJSON(#""lockScreenBackground":false,"#))
        XCTAssertEqual(off.lockScreenBackground, false)
        XCTAssertFalse(off.drawsLockScreenBackground)
        let missing = try JSONDecoder().decode(Snapshot.self, from: snapshotJSON(""))
        XCTAssertNil(missing.lockScreenBackground)
        XCTAssertTrue(missing.drawsLockScreenBackground, "an older cached snapshot keeps its backdrop")
        // Round trip keeps the value.
        let again = try JSONDecoder().decode(Snapshot.self, from: JSONEncoder().encode(off))
        XCTAssertEqual(again, off)
    }

    // MARK: Tap rule

    func testWholeWidgetTapFamilies() {
        XCTAssertTrue(Family.systemSmall.usesWholeWidgetTap)
        for family in accessory { XCTAssertTrue(family.usesWholeWidgetTap, "\(family)") }
        XCTAssertFalse(Family.systemMedium.usesWholeWidgetTap)
        XCTAssertFalse(Family.systemLarge.usesWholeWidgetTap)
    }

    // MARK: Messages

    func testAccessoryMessageTexts() {
        let snap = PlaceholderSnapshot.make(family: .accessoryCircular)
        let glyphStates: [WidgetEntryContent] = [.unpaired, .unconfigured, .error("Can't reach widgfred")]
        for state in glyphStates {
            XCTAssertEqual(AccessoryMessage.text(for: state, family: .accessoryCircular), .appGlyph)
            XCTAssertEqual(AccessoryMessage.text(for: state, family: .accessoryRectangular), .words("Open Widgfred"))
            XCTAssertEqual(AccessoryMessage.text(for: state, family: .accessoryInline), .words("Widgfred"))
        }
        let unavailable = WidgetEntryContent.unavailable("Water isn't available in this size")
        XCTAssertEqual(AccessoryMessage.text(for: unavailable, family: .accessoryCircular), .appGlyph)
        XCTAssertEqual(AccessoryMessage.text(for: unavailable, family: .accessoryRectangular), .words("Not available in this size"))
        XCTAssertEqual(AccessoryMessage.text(for: unavailable, family: .accessoryInline), .words("Not available"))
        let off = WidgetEntryContent.turnedOff("Water")
        XCTAssertEqual(AccessoryMessage.text(for: off, family: .accessoryCircular), .appGlyph)
        XCTAssertEqual(AccessoryMessage.text(for: off, family: .accessoryRectangular), .words("Water is off"))
        XCTAssertEqual(AccessoryMessage.text(for: off, family: .accessoryInline), .words("Water is off"))
        // A snapshot or a Home Screen family has no accessory message.
        for family in accessory { XCTAssertNil(AccessoryMessage.text(for: .snapshot(snap), family: family)) }
        XCTAssertNil(AccessoryMessage.text(for: .unpaired, family: .systemSmall))
    }

    // MARK: Placeholders

    func testAccessoryPlaceholders() {
        let circular = PlaceholderSnapshot.make(family: .accessoryCircular)
        guard case .gauge = circular.root else { return XCTFail("circular placeholder is a gauge") }
        let rect = PlaceholderSnapshot.make(family: .accessoryRectangular)
        guard case .hStack(let row) = rect.root, row.children.contains(where: { if case .text = $0 { true } else { false } }) else {
            return XCTFail("rectangular placeholder is a title-and-value row")
        }
        let inline = PlaceholderSnapshot.make(family: .accessoryInline)
        XCTAssertEqual(InlineContent(flattening: inline.root)?.icon?.name, "sparkles")
        XCTAssertNotNil(InlineContent(flattening: inline.root)?.text)
        for family in accessory { XCTAssertEqual(PlaceholderSnapshot.make(family: family).family, family) }
    }

    // MARK: Backdrop, marks, stale chip

    func testBackdropDecision() {
        for family in [Family.accessoryCircular, .accessoryRectangular] {
            XCTAssertTrue(AccessoryRules.drawsBackdrop(family: family, lockScreenBackground: true))
            XCTAssertFalse(AccessoryRules.drawsBackdrop(family: family, lockScreenBackground: false))
        }
        XCTAssertFalse(AccessoryRules.drawsBackdrop(family: .accessoryInline, lockScreenBackground: true))
        XCTAssertFalse(AccessoryRules.drawsBackdrop(family: .accessoryInline, lockScreenBackground: false))
        XCTAssertFalse(AccessoryRules.drawsBackdrop(family: .systemSmall, lockScreenBackground: true))
    }

    /// The round size shows only a glyph, so VoiceOver reads the words the rectangle would show.
    func testAccessoryMessageAccessibilityLabels() {
        XCTAssertEqual(AccessoryMessage.accessibilityLabel(for: .unpaired), "Open Widgfred")
        XCTAssertEqual(AccessoryMessage.accessibilityLabel(for: .unconfigured), "Open Widgfred")
        XCTAssertEqual(AccessoryMessage.accessibilityLabel(for: .error("boom")), "Open Widgfred")
        XCTAssertEqual(AccessoryMessage.accessibilityLabel(for: .unavailable("x")), "Not available in this size")
        XCTAssertEqual(AccessoryMessage.accessibilityLabel(for: .turnedOff("Water")), "Water is off")
    }

    /// The round size is clipped to a circle: its marks sit together at the top centre, not in the corners.
    func testMarkPlacement() {
        XCTAssertEqual(AccessoryRules.markPlacement(family: .accessoryCircular), .topCenter)
        for family in [Family.accessoryRectangular, .accessoryInline, .systemSmall, .systemMedium, .systemLarge] {
            XCTAssertEqual(AccessoryRules.markPlacement(family: family), .corners, "\(family)")
        }
    }

    func testPendingAndUndoMarks() {
        XCTAssertEqual(AccessoryRules.pendingMark(family: .accessoryInline), .hidden)
        XCTAssertEqual(AccessoryRules.pendingMark(family: .accessoryCircular), .glyph)
        XCTAssertEqual(AccessoryRules.pendingMark(family: .accessoryRectangular), .chip)
        XCTAssertEqual(AccessoryRules.pendingMark(family: .systemSmall), .chip)
        XCTAssertEqual(AccessoryRules.undo(family: .accessoryInline), .hidden)
        XCTAssertEqual(AccessoryRules.undo(family: .accessoryCircular), .glyph)
        XCTAssertEqual(AccessoryRules.undo(family: .accessoryRectangular), .chip)
        XCTAssertEqual(AccessoryRules.undo(family: .systemLarge), .chip)
    }

    func testStaleIndicator() {
        XCTAssertEqual(AccessoryRules.staleIndicator(family: .accessoryInline), .hidden)
        XCTAssertEqual(AccessoryRules.staleIndicator(family: .accessoryCircular), .glyph)
        XCTAssertEqual(AccessoryRules.staleIndicator(family: .accessoryRectangular), .chip)
        XCTAssertEqual(AccessoryRules.staleIndicator(family: .systemMedium), .chip)
    }

    func testTextLimits() {
        XCTAssertEqual(AccessoryRules.textLimits(family: .accessoryRectangular).lineLimit, 3)
        XCTAssertNotNil(AccessoryRules.textLimits(family: .accessoryRectangular).minScale)
        XCTAssertNotNil(AccessoryRules.textLimits(family: .accessoryCircular).minScale)
        XCTAssertNil(AccessoryRules.textLimits(family: .systemSmall).minScale)
        XCTAssertNil(AccessoryRules.textLimits(family: .systemSmall).lineLimit)
    }

    // MARK: Inline flattening

    func testInlineFlattening() {
        let tree = Node.hStack(HStackNode(children: [
            .icon(IconNode(name: "drop", size: 12, common: CommonProps(open: OpenAction(screen: "main")))),
            .text(TextNode(text: "3 of 8", font: .style(.headline))),
        ]))
        let flat = InlineContent(flattening: tree)
        XCTAssertEqual(flat?.icon?.name, "drop")
        XCTAssertEqual(flat?.text?.text, "3 of 8")
        XCTAssertEqual(flat?.plainText, "3 of 8")
        // Taps and styling on the nodes are dropped: inline is plain content.
        XCTAssertEqual(flat?.icon?.common, CommonProps())
        XCTAssertEqual(flat?.text?.common, CommonProps())

        let textOnly = InlineContent(flattening: .text(TextNode(text: "Smoke-free 12 days")))
        XCTAssertNil(textOnly?.icon)
        XCTAssertEqual(textOnly?.plainText, "Smoke-free 12 days")

        XCTAssertNil(InlineContent(flattening: .spacer(SpacerNode())))
    }

    func testInlineIgnoresButtons() {
        let change = ChangeAction(store: "water", item: "glasses", op: .add)
        let node = Node.hStack(HStackNode(children: [
            .icon(IconNode(name: "plus")),
            .text(TextNode(text: "Add", common: CommonProps(change: change))),
        ]))
        let flat = InlineContent(flattening: node)
        XCTAssertEqual(flat?.plainText, "Add")
        XCTAssertNil(flat?.text?.common.change)
        XCTAssertNil(flat?.text?.common.check)
    }

    // MARK: App page preview

    func testPreviewRule() {
        let circular = Family.accessoryCircular.preview(lockScreenBackground: true)
        XCTAssertEqual(circular, FamilyPreview(label: "Lock Screen: round", shape: .circle, greyTint: true, drawsBackdrop: true))
        let rect = Family.accessoryRectangular.preview(lockScreenBackground: false)
        XCTAssertEqual(rect, FamilyPreview(label: "Lock Screen: rectangle", shape: .roundedRectangle(cornerRadius: 12), greyTint: true, drawsBackdrop: false))
        let inline = Family.accessoryInline.preview(lockScreenBackground: true)
        XCTAssertEqual(inline, FamilyPreview(label: "Lock Screen: one line", shape: .none, greyTint: true, drawsBackdrop: false))
        let small = Family.systemSmall.preview(lockScreenBackground: true)
        XCTAssertEqual(small.shape, .roundedRectangle(cornerRadius: 22))
        XCTAssertFalse(small.greyTint)
        XCTAssertFalse(small.drawsBackdrop)
    }

    // MARK: Rendering

    @MainActor
    func testRendersAccessoryPlaceholdersAtTheirSize() {
        for family in accessory {
            for lockScreenBackground in [true, false] {
                var snapshot = PlaceholderSnapshot.make(family: family)
                snapshot.lockScreenBackground = lockScreenBackground
                let renderer = ImageRenderer(content: SnapshotView(snapshot: snapshot, mode: .preview))
                renderer.scale = 1
                XCTAssertEqual(renderer.cgImage?.width, Int(family.referenceSize.width), "\(family)")
                XCTAssertEqual(renderer.cgImage?.height, Int(family.referenceSize.height), "\(family)")
            }
        }
    }

    @MainActor
    func testRendersAccessoryMessages() {
        for family in accessory {
            let view = AccessoryMessageView(content: .turnedOff("Water"), family: family)
                .frame(width: family.referenceSize.width, height: family.referenceSize.height)
            XCTAssertNotNil(ImageRenderer(content: view).cgImage, "\(family)")
        }
    }
}
