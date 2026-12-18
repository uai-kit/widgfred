import XCTest
@testable import WidgetCore

final class SchemaTests: XCTestCase {
    func testDecodesEveryGoldenFixture() throws {
        let files = try Repo.fixtureFiles()
        XCTAssertGreaterThanOrEqual(files.count, 3)
        for file in files {
            let snapshot = try JSONDecoder().decode(Snapshot.self, from: Data(contentsOf: file))
            XCTAssertTrue(snapshot.isSupported, file.lastPathComponent)
            XCTAssertFalse(containsUnsupported(snapshot.root), "\(file.lastPathComponent) has an unsupported node")
            XCTAssertNotNil(snapshot.nextRefreshDate, file.lastPathComponent)
            XCTAssertNotNil(snapshot.generatedAtDate, file.lastPathComponent)
        }
    }

    func testRoundTripEquality() throws {
        for file in try Repo.fixtureFiles() {
            let original = try JSONDecoder().decode(Snapshot.self, from: Data(contentsOf: file))
            let encoded = try JSONEncoder().encode(original)
            let again = try JSONDecoder().decode(Snapshot.self, from: encoded)
            XCTAssertEqual(original, again, file.lastPathComponent)
        }
    }

    func testKitchenSinkDetails() throws {
        let url = Repo.fixturesDir.appendingPathComponent("kitchen-sink-large.json")
        let s = try JSONDecoder().decode(Snapshot.self, from: Data(contentsOf: url))
        XCTAssertEqual(s.family, .systemLarge)
        XCTAssertEqual(s.fullBleed, false)
        guard case .linearGradient(let colors, let angle) = s.background else { return XCTFail("gradient expected") }
        XCTAssertEqual(colors.count, 2)
        XCTAssertEqual(angle, 135)
        guard case .vStack(let root) = s.root else { return XCTFail("VStack root") }
        XCTAssertEqual(root.spacing, 10)
        XCTAssertEqual(root.align, .leading)
        XCTAssertEqual(root.children.count, 8)
    }

    func testUnknownNodeTypeDecodesToUnsupported() throws {
        let json = """
        { "type": "VStack", "children": [
            { "type": "Hologram", "intensity": 11 },
            { "type": "Text", "text": "ok" } ] }
        """
        let node = try JSONDecoder().decode(Node.self, from: Data(json.utf8))
        guard case .vStack(let v) = node else { return XCTFail() }
        XCTAssertEqual(v.children.count, 2)
        XCTAssertEqual(v.children[0], .unsupported("Hologram"))
        XCTAssertNil(v.children[0].common)
        guard case .text(let t) = v.children[1] else { return XCTFail() }
        XCTAssertEqual(t.text, "ok")
    }

    func testNewerSchemaVersionIsFlaggedUnsupported() throws {
        let json = """
        { "schemaVersion": 2, "definitionId": "d", "version": 1, "family": "systemSmall",
          "generatedAt": "2026-01-01T00:00:00Z", "hash": "h", "nextRefresh": "2026-01-01T01:00:00Z",
          "root": { "type": "Teleporter" } }
        """
        let s = try JSONDecoder().decode(Snapshot.self, from: Data(json.utf8))
        XCTAssertFalse(s.isSupported)
        XCTAssertEqual(s.root, .unsupported("Teleporter"))
        XCTAssertNotNil(s.nextRefreshDate) // no fractional seconds
    }

    func testCommonPropsAndFrame() throws {
        let json = """
        { "type": "Spacer", "minLength": 4, "padding": { "horizontal": 8, "top": 2 },
          "frame": { "maxWidth": "infinity", "height": 70, "alignment": "topLeading" },
          "cornerRadius": 8, "opacity": 0.5, "hidden": true, "privacy": true, "accentable": true,
          "background": { "light": "#FFFFFF", "dark": "black" } }
        """
        guard case .spacer(let n) = try JSONDecoder().decode(Node.self, from: Data(json.utf8)) else { return XCTFail() }
        XCTAssertEqual(n.minLength, 4)
        XCTAssertEqual(n.common.frame?.maxWidth, .infinity)
        XCTAssertEqual(n.common.frame?.height, 70)
        XCTAssertEqual(n.common.frame?.alignment, .topLeading)
        XCTAssertEqual(n.common.hidden, true)
        guard case .edges(let e) = n.common.padding else { return XCTFail() }
        XCTAssertEqual(e.resolved.top, 2)
        XCTAssertEqual(e.resolved.leading, 8)
        XCTAssertEqual(e.resolved.bottom, 0)
        guard case .all(8) = try JSONDecoder().decode(Padding.self, from: Data("8".utf8)) else { return XCTFail() }
        XCTAssertEqual(try JSONDecoder().decode(FrameLimit.self, from: Data("120.5".utf8)), .points(120.5))
    }

    func testFontSpecAndShapes() throws {
        XCTAssertEqual(try JSONDecoder().decode(FontSpec.self, from: Data("44".utf8)), .size(44))
        XCTAssertEqual(try JSONDecoder().decode(FontSpec.self, from: Data("\"caption\"".utf8)), .style(.caption))
        let shape = try JSONDecoder().decode(Node.self, from: Data(##"{"type":"RoundedRectangle","radius":12,"fill":"#FFFFFF26"}"##.utf8))
        guard case .shape(let s) = shape else { return XCTFail() }
        XCTAssertEqual(s.shape, .roundedRectangle)
        XCTAssertEqual(s.radius, 12)
    }

    func testDefinitionSummaryDropsUnknownFamilies() throws {
        let json = #"[{"id":"wd_1","name":"Bookings","version":2,"families":["systemSmall","accessoryCircular"]}]"#
        let list = try JSONDecoder().decode([DefinitionSummary].self, from: Data(json.utf8))
        XCTAssertEqual(list, [DefinitionSummary(id: "wd_1", name: "Bookings", version: 2, families: [.systemSmall])])
    }

    private func containsUnsupported(_ node: Node) -> Bool {
        switch node {
        case .unsupported: true
        case .vStack(let n): n.children.contains(where: containsUnsupported)
        case .hStack(let n): n.children.contains(where: containsUnsupported)
        case .scrollView(let n): n.children.contains(where: containsUnsupported)
        case .zStack(let n): n.children.contains(where: containsUnsupported)
        default: false
        }
    }
}

final class ColorTests: XCTestCase {
    private func color(_ json: String) throws -> WidgetColor {
        try JSONDecoder().decode(WidgetColor.self, from: Data(json.utf8))
    }

    func testHex() throws {
        XCTAssertEqual(try color("\"#0A84FF\""), .literal(.rgba(RGBA(r: 0x0A, g: 0x84, b: 0xFF))))
        XCTAssertEqual(try color("\"#FFFFFF26\""), .literal(.rgba(RGBA(r: 255, g: 255, b: 255, a: 0x26))))
    }

    func testSemantic() throws {
        XCTAssertEqual(try color("\"secondary\""), .literal(.semantic(.secondary)))
        XCTAssertEqual(try color("\"mint\""), .literal(.semantic(.mint)))
    }

    func testUnknownLiteralDegradesInsteadOfThrowing() throws {
        XCTAssertEqual(try color("\"ultraviolet\""), .literal(.unknown("ultraviolet")))
        XCTAssertEqual(try color("\"#12345\""), .literal(.unknown("#12345")))
    }

    func testLightDark() throws {
        XCTAssertEqual(
            try color(##"{"light":"#FFFFFF","dark":"black"}"##),
            .adaptive(light: .rgba(RGBA(r: 255, g: 255, b: 255)), dark: .semantic(.black))
        )
    }

    func testLinearGradient() throws {
        XCTAssertEqual(
            try color(##"{"gradient":"linear","colors":["#0A84FF","purple"],"angle":135}"##),
            .linearGradient(colors: [.rgba(RGBA(r: 0x0A, g: 0x84, b: 0xFF)), .semantic(.purple)], angle: 135)
        )
        guard case .linearGradient(_, nil) = try color(#"{"gradient":"linear","colors":["red","blue"]}"#) else {
            return XCTFail("angle should be optional")
        }
    }

    func testAllVariantsRoundTrip() throws {
        for json in [
            "\"#0A84FF\"", "\"#0A84FF80\"", "\"accent\"",
            ##"{"light":"#FFFFFF","dark":"#1C1C1E"}"##,
            ##"{"gradient":"linear","colors":["red","#00FF00"],"angle":45}"##,
        ] {
            let c = try color(json)
            XCTAssertEqual(try JSONDecoder().decode(WidgetColor.self, from: JSONEncoder().encode(c)), c, json)
        }
    }

    func testRejectsGarbage() {
        XCTAssertThrowsError(try color("42"))
        XCTAssertThrowsError(try color(#"{"nope":1}"#))
    }
}

final class IconTests: XCTestCase {
    private struct Entry: Decodable { let name: String; let sfSymbol: String }

    func testEveryIconMatchesIconsJSON() throws {
        let entries = try JSONDecoder().decode([Entry].self, from: Data(contentsOf: Repo.iconsJSON))
        XCTAssertFalse(entries.isEmpty)
        for e in entries {
            XCTAssertEqual(IconMap.sfSymbol(for: e.name), e.sfSymbol, "icon \(e.name)")
        }
        // No stale extras in the Swift table.
        XCTAssertEqual(Set(IconMap.sfSymbols.keys), Set(entries.map(\.name)))
    }
}

final class ScreenSchemaTests: XCTestCase {
    func testDecodesEveryScreenFixtureAndRoundTrips() throws {
        let files = try Repo.screenFiles()
        XCTAssertFalse(files.isEmpty)
        for file in files {
            let screen = try JSONDecoder().decode(ScreenSnapshot.self, from: Data(contentsOf: file))
            XCTAssertTrue(screen.isSupported, file.lastPathComponent)
            XCTAssertFalse(screen.root.containsUnsupported, "\(file.lastPathComponent) has an unsupported node")
            let again = try JSONDecoder().decode(ScreenSnapshot.self, from: JSONEncoder().encode(screen))
            XCTAssertEqual(screen, again, file.lastPathComponent)
        }
    }

    func testArticleFixtureDetails() throws {
        let screen = try JSONDecoder().decode(
            ScreenSnapshot.self, from: Data(contentsOf: Repo.screensDir.appendingPathComponent("article.json"))
        )
        XCTAssertEqual(screen.definitionId, "wd_fixture_news")
        XCTAssertEqual(screen.screen, "article")
        XCTAssertEqual(screen.params, ["id": .string("n1")])
        XCTAssertEqual(screen.title, "City")
        guard case .scrollView(let root) = screen.root else { return XCTFail("ScrollView root") }
        XCTAssertEqual(root.align, .leading)
        XCTAssertEqual(root.spacing, 14)
        XCTAssertEqual(root.children.count, 9)
        XCTAssertEqual(screen.root.firstOpen, OpenAction(screen: "article", params: ["id": .string("n2")]))
    }

    func testNewsSnapshotKeepsOpenOnNodes() throws {
        let s = try JSONDecoder().decode(
            Snapshot.self, from: Data(contentsOf: Repo.fixturesDir.appendingPathComponent("news-medium.json"))
        )
        XCTAssertEqual(s.family, .systemMedium)
        XCTAssertEqual(s.firstOpen, OpenAction(screen: "article", params: ["id": .string("n1")]))
        XCTAssertEqual(IconMap.sfSymbol(for: "newspaper"), "newspaper")
        XCTAssertEqual(IconMap.sfSymbol(for: "chevron-right"), "chevron.right")
    }

    func testParamsKeepJSONTypes() throws {
        let json = #"{"screen":"s","params":{"s":"1","n":1.5,"i":2,"b":true,"f":false}}"#
        let open = try JSONDecoder().decode(OpenAction.self, from: Data(json.utf8))
        XCTAssertEqual(open.params, ["s": .string("1"), "n": .number(1.5), "i": .number(2), "b": .bool(true), "f": .bool(false)])
        XCTAssertEqual(try JSONDecoder().decode(OpenAction.self, from: JSONEncoder().encode(open)), open)
        XCTAssertNil(try JSONDecoder().decode(OpenAction.self, from: Data(#"{"screen":"s"}"#.utf8)).params.first)
    }

    func testScrollViewNodeRoundTripAndCommonOpen() throws {
        let json = #"""
        {"type":"ScrollView","align":"leading","spacing":3,"open":{"screen":"a","params":{"id":"x"}},"children":[{"type":"Divider"}]}
        """#
        let node = try JSONDecoder().decode(Node.self, from: Data(json.utf8))
        guard case .scrollView(let n) = node else { return XCTFail() }
        XCTAssertEqual(n.spacing, 3)
        XCTAssertEqual(n.common.open, OpenAction(screen: "a", params: ["id": .string("x")]))
        XCTAssertEqual(try JSONDecoder().decode(Node.self, from: JSONEncoder().encode(node)), node)
    }

    func testFirstOpenSkipsHiddenNodesAndTheirSubtrees() throws {
        let json = #"""
        {"type":"VStack","children":[
          {"type":"Text","text":"a","hidden":true,"open":{"screen":"hidden-self"}},
          {"type":"HStack","hidden":true,"children":[{"type":"Text","text":"b","open":{"screen":"hidden-child"}}]},
          {"type":"Text","text":"no open"},
          {"type":"HStack","children":[
            {"type":"Text","text":"c","open":{"screen":"first","params":{"id":"1"}}}]},
          {"type":"Text","text":"d","open":{"screen":"second"}}]}
        """#
        let node = try JSONDecoder().decode(Node.self, from: Data(json.utf8))
        XCTAssertEqual(node.firstOpen, OpenAction(screen: "first", params: ["id": .string("1")]))

        // A parent's own open comes before its children's.
        let parent = Node.vStack(VStackNode(children: [.text(TextNode(common: CommonProps(open: OpenAction(screen: "child"))))],
                                            common: CommonProps(open: OpenAction(screen: "parent"))))
        XCTAssertEqual(parent.firstOpen?.screen, "parent")

        XCTAssertNil(Node.vStack(VStackNode(children: [.text(TextNode(text: "x"))])).firstOpen)
        XCTAssertNil(Node.unsupported("Hologram").firstOpen)
    }
}

extension Node {
    fileprivate var containsUnsupported: Bool {
        if case .unsupported = self { return true }
        return childNodes.contains { $0.containsUnsupported }
    }
}
