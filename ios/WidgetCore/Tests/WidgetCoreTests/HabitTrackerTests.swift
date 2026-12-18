import SwiftUI
import XCTest
@testable import WidgetCore

/// Built-in lists, `check` and the Heatmap node (docs/api.md: "Check today", "Heatmap node").
final class CheckDecodeTests: XCTestCase {
    private func node(_ json: String) throws -> Node {
        try JSONDecoder().decode(Node.self, from: Data(json.utf8))
    }

    func testDecodesCheckInCommonProps() throws {
        let n = try node(#"{"type":"Icon","name":"check","check":{"list":"habits","item":"run","done":true}}"#)
        XCTAssertEqual(n.common?.check, CheckAction(list: "habits", item: "run", done: true))
        XCTAssertNil(n.common?.open)
        XCTAssertEqual(try JSONDecoder().decode(Node.self, from: JSONEncoder().encode(n)), n)
    }

    func testCheckDoneDefaultsToFalseAndExtraFieldsAreTolerated() throws {
        let n = try node(#"{"type":"Text","text":"x","check":{"list":"habits","item":"run","future":1}}"#)
        XCTAssertEqual(n.common?.check, CheckAction(list: "habits", item: "run", done: false))
    }

    func testNodeWithoutCheckHasNone() throws {
        XCTAssertNil(try node(#"{"type":"Text","text":"x"}"#).common?.check)
    }

    func testDecodesHeatmapWithDefaults() throws {
        let n = try node(#"{"type":"Heatmap","values":[true,false,1,0,2.5],"surprise":"ok"}"#)
        guard case .heatmap(let h) = n else { return XCTFail("heatmap") }
        XCTAssertEqual(h.values, [true, false, true, false, true])
        XCTAssertNil(h.rows)
        XCTAssertEqual(h.effectiveRows, 7)
        XCTAssertEqual(h.effectiveShape, .square)
        XCTAssertNil(h.color)
        XCTAssertNil(h.emptyColor)
        XCTAssertNil(h.spacing)
    }

    func testDecodesHeatmapProps() throws {
        let json = #"""
        {"type":"Heatmap","values":[1,0,1],"rows":3.0,"color":"#34C759","emptyColor":{"light":"#EEEEEE","dark":"#222222"},
         "shape":"circle","spacing":3,"check":{"list":"l","item":"i","done":false}}
        """#
        guard case .heatmap(let h) = try node(json) else { return XCTFail("heatmap") }
        XCTAssertEqual(h.rows, 3)
        XCTAssertEqual(h.shape, .circle)
        XCTAssertEqual(h.spacing, 3)
        XCTAssertEqual(h.color, .literal(.rgba(RGBA(r: 0x34, g: 0xC7, b: 0x59))))
        XCTAssertEqual(h.emptyColor, .adaptive(light: .rgba(RGBA(r: 0xEE, g: 0xEE, b: 0xEE)), dark: .rgba(RGBA(r: 0x22, g: 0x22, b: 0x22))))
        XCTAssertEqual(h.common.check, CheckAction(list: "l", item: "i", done: false))
        let again = try JSONDecoder().decode(Node.self, from: JSONEncoder().encode(Node.heatmap(h)))
        XCTAssertEqual(again, .heatmap(h))
    }

    func testHeatmapWithoutValuesIsEmpty() throws {
        guard case .heatmap(let h) = try node(#"{"type":"Heatmap"}"#) else { return XCTFail("heatmap") }
        XCTAssertEqual(h.values, [])
    }
}

final class HeatmapLayoutTests: XCTestCase {
    func testCellSizeIsLimitedByWidth() {
        // 168 values / 7 rows = 24 columns; (300 - 23*2) / 24 = 10.58…, (100 - 6*2) / 7 = 12.57…
        let l = HeatmapLayout(count: 168, rows: 7, spacing: 2, width: 300, height: 100)
        XCTAssertEqual(l.columns, 24)
        XCTAssertEqual(l.cell, (300 - 23 * 2) / 24, accuracy: 1e-9)
    }

    func testCellSizeIsLimitedByHeight() {
        let l = HeatmapLayout(count: 14, rows: 7, spacing: 2, width: 300, height: 50)
        XCTAssertEqual(l.columns, 2)
        XCTAssertEqual(l.cell, (50 - 6 * 2) / 7, accuracy: 1e-9)
    }

    func testPartialLastColumnCountsAndOrderIsColumnMajor() {
        let l = HeatmapLayout(count: 10, rows: 7, spacing: 1, width: 100, height: 100)
        XCTAssertEqual(l.columns, 2)
        let first = l.origin(of: 0), second = l.origin(of: 1), eighth = l.origin(of: 7)
        // Relative to the first cell (the grid is centred in its box).
        XCTAssertEqual(second.x, first.x)
        XCTAssertEqual(second.y - first.y, l.cell + 1, accuracy: 1e-9)
        XCTAssertEqual(eighth.x - first.x, l.cell + 1, accuracy: 1e-9)
        XCTAssertEqual(eighth.y, first.y)
    }

    func testGridIsCentredInItsBoxLikeThePreview() {
        // Height-limited: 2 columns in a 300pt-wide box, so the grid sits in the middle horizontally.
        let l = HeatmapLayout(count: 14, rows: 7, spacing: 2, width: 300, height: 50)
        let gridWidth = 2 * l.cell + 2
        XCTAssertEqual(l.origin(of: 0).x, (300 - gridWidth) / 2, accuracy: 1e-9)
        XCTAssertEqual(l.origin(of: 0).y, 0, accuracy: 1e-9)
        // Width-limited: centred vertically.
        let w = HeatmapLayout(count: 168, rows: 7, spacing: 2, width: 300, height: 200)
        let gridHeight = 7 * w.cell + 6 * 2
        XCTAssertEqual(w.origin(of: 0).y, (200 - gridHeight) / 2, accuracy: 1e-9)
        XCTAssertEqual(w.origin(of: 0).x, 0, accuracy: 1e-9)
    }

    func testVoiceOverSummaryCountsDoneDays() {
        let node = HeatmapNode(values: [true, false, true, true])
        XCTAssertEqual(node.accessibilitySummary, "3 of 4 days done")
        XCTAssertEqual(CheckAction(list: "habits", item: "run", done: true).accessibilityValue, "Done today")
        XCTAssertEqual(CheckAction(list: "habits", item: "run", done: false).accessibilityValue, "Not done today")
    }

    func testDegenerateInputsNeverGoNegativeOrCrash() {
        XCTAssertEqual(HeatmapLayout(count: 0, rows: 7, spacing: 2, width: 100, height: 100).cell, 0)
        XCTAssertEqual(HeatmapLayout(count: 5, rows: 0, spacing: 2, width: 100, height: 100).columns, 5)
        XCTAssertEqual(HeatmapLayout(count: 100, rows: 7, spacing: 8, width: 10, height: 10).cell, 0)
    }
}

final class CheckStrategyRenderTests: XCTestCase {
    @MainActor
    final class Recorder {
        var actions: [CheckAction] = []
    }

    private let tapNode = Node.text(TextNode(
        text: "tap", common: CommonProps(check: CheckAction(list: "habits", item: "run", done: true))
    ))

    @MainActor
    func testNodeWithCheckInvokesInjectedStrategyWithDecodedAction() throws {
        let json = #"{"type":"VStack","children":[{"type":"Text","text":"a"},{"type":"Text","text":"b","check":{"list":"habits","item":"run","done":true}}]}"#
        let node = try JSONDecoder().decode(Node.self, from: Data(json.utf8))
        let recorder = Recorder()
        let strategy = CheckStrategy { action, content in
            recorder.actions.append(action)
            return content
        }
        let renderer = ImageRenderer(content: NodeView(node: node).frame(width: 100, height: 100).environment(\.checkStrategy, strategy))
        XCTAssertNotNil(renderer.cgImage)
        XCTAssertEqual(recorder.actions, [CheckAction(list: "habits", item: "run", done: true)])
    }

    @MainActor
    func testHiddenNodeAndNodeWithoutCheckDoNotInvokeStrategy() {
        let recorder = Recorder()
        let strategy = CheckStrategy { action, content in recorder.actions.append(action); return content }
        let hidden = Node.text(TextNode(text: "h", common: CommonProps(check: CheckAction(list: "l", item: "i", done: false), hidden: true)))
        let plain = Node.text(TextNode(text: "p"))
        for node in [hidden, plain] {
            _ = ImageRenderer(content: NodeView(node: node).environment(\.checkStrategy, strategy)).cgImage
        }
        XCTAssertEqual(recorder.actions, [])
    }

    @MainActor
    func testDefaultStrategyRendersContentUnwrapped() {
        let wrapped = ImageRenderer(content: NodeView(node: tapNode).frame(width: 80, height: 40))
        let bare = ImageRenderer(content: NodeView(node: .text(TextNode(text: "tap"))).frame(width: 80, height: 40))
        XCTAssertNotNil(wrapped.cgImage)
        XCTAssertEqual(wrapped.cgImage?.width, bare.cgImage?.width)
        XCTAssertEqual(wrapped.cgImage?.height, bare.cgImage?.height)
    }

    @MainActor
    func testHeatmapRendersInBothSchemes() {
        let heatmap = Node.heatmap(HeatmapNode(
            values: (0..<168).map { $0 % 3 == 0 }, color: .literal(.semantic(.green)), shape: .circle,
            common: CommonProps(frame: Frame(width: 200, height: 80))
        ))
        for scheme in [ColorScheme.light, .dark] {
            let renderer = ImageRenderer(content: NodeView(node: heatmap).environment(\.colorScheme, scheme))
            XCTAssertEqual(renderer.cgImage?.width, 200)
            XCTAssertEqual(renderer.cgImage?.height, 80)
        }
    }
}

final class APIClientCheckTests: XCTestCase {
    private func client(token: String? = "tok123") -> APIClient {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        return APIClient(baseURL: URL(string: "http://localhost:8787")!, token: token, session: URLSession(configuration: config))
    }

    func testCheckPostsDesiredStateAndDecodesResult() async throws {
        StubURLProtocol.install { _ in (200, [:], Data(#"{"done":true,"day":"2026-12-19"}"#.utf8)) }
        let result = try await client().check(definitionId: "wd_1", list: "habits", item: "run", done: true)
        XCTAssertEqual(result, CheckResult(done: true, day: "2026-12-19"))

        XCTAssertEqual(StubURLProtocol.seen.count, 1)
        let req = try XCTUnwrap(StubURLProtocol.seen.last)
        XCTAssertEqual(req.httpMethod, "POST")
        XCTAssertEqual(req.url?.absoluteString, "http://localhost:8787/v1/device/checks")
        XCTAssertEqual(req.value(forHTTPHeaderField: "Authorization"), "Bearer tok123")
        XCTAssertEqual(req.value(forHTTPHeaderField: "Content-Type"), "application/json")
        let body = try JSONSerialization.jsonObject(with: XCTUnwrap(bodyData(of: req))) as? [String: Any]
        XCTAssertEqual(body?["definitionId"] as? String, "wd_1")
        XCTAssertEqual(body?["list"] as? String, "habits")
        XCTAssertEqual(body?["item"] as? String, "run")
        XCTAssertEqual(body?["done"] as? Bool, true)
        XCTAssertEqual(Set(body?.keys.map { $0 } ?? []), ["definitionId", "list", "item", "done"])
    }

    func testCheckClearSendsDoneFalse() async throws {
        StubURLProtocol.install { _ in (200, [:], Data(#"{"done":false,"day":"2026-12-19"}"#.utf8)) }
        let result = try await client().check(definitionId: "wd_1", list: "habits", item: "run", done: false)
        XCTAssertFalse(result.done)
        let body = try JSONSerialization.jsonObject(with: XCTUnwrap(bodyData(of: XCTUnwrap(StubURLProtocol.seen.last)))) as? [String: Any]
        XCTAssertEqual(body?["done"] as? Bool, false)
    }

    func testCheck404ThrowsNotFoundAfterOneRequest() async {
        StubURLProtocol.install { _ in (404, [:], Data(#"{"error":"not_found"}"#.utf8)) }
        do {
            _ = try await client().check(definitionId: "wd_1", list: "habits", item: "nope", done: true)
            XCTFail("should throw")
        } catch let e as APIError {
            guard case .notFound = e else { return XCTFail("got \(e)") }
        } catch { XCTFail("\(error)") }
        XCTAssertEqual(StubURLProtocol.seen.count, 1)
    }

    func testCheck401MapsToRevokedAnd400ToHTTPError() async {
        StubURLProtocol.install { _ in (401, [:], Data(#"{"error":"revoked"}"#.utf8)) }
        do {
            _ = try await client().check(definitionId: "wd_1", list: "habits", item: "run", done: true)
            XCTFail("should throw")
        } catch let e as APIError {
            guard case .revoked = e else { return XCTFail("got \(e)") }
        } catch { XCTFail("\(error)") }

        StubURLProtocol.install { _ in (400, [:], Data(#"{"error":"invalid_body"}"#.utf8)) }
        do {
            _ = try await client().check(definitionId: "wd_1", list: "habits", item: "run", done: true)
            XCTFail("should throw")
        } catch let e as APIError {
            guard case .http(let status, let code, _) = e else { return XCTFail("got \(e)") }
            XCTAssertEqual(status, 400)
            XCTAssertEqual(code, "invalid_body")
        } catch { XCTFail("\(error)") }
    }

    func testCheckWithoutTokenThrowsNotPairedWithoutRequest() async {
        StubURLProtocol.install { _ in (200, [:], Data()) }
        do {
            _ = try await client(token: nil).check(definitionId: "wd_1", list: "habits", item: "run", done: true)
            XCTFail("should throw")
        } catch let e as APIError {
            guard case .notPaired = e else { return XCTFail("got \(e)") }
        } catch { XCTFail("\(error)") }
        XCTAssertEqual(StubURLProtocol.seen.count, 0)
    }
}
