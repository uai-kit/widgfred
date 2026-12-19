import SwiftUI
import XCTest
@testable import WidgetCore

/// Value blocks: `change` on a node, `POST /v1/device/values`, and the hub wording for `value.set`, "values" permission
/// and stores (docs/api.md; plan S5, S6).
final class ChangeDecodeTests: XCTestCase {
    private func node(_ json: String) throws -> Node {
        try JSONDecoder().decode(Node.self, from: Data(json.utf8))
    }

    private func utc() -> Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }

    func testDecodesAddChangeWithAllResolvedFields() throws {
        let n = try node("""
        {"type":"Text","text":"+","change":{"store":"water","item":"glasses","op":"add","add":1,"value":3,"kind":"count",
         "itemName":"Glasses","label":"Add 1 to Glasses, 3 of 8","goal":8}}
        """)
        let c = try XCTUnwrap(n.common?.change)
        XCTAssertEqual(c.store, "water")
        XCTAssertEqual(c.item, "glasses")
        XCTAssertEqual(c.op, .add)
        XCTAssertEqual(c.add, 1)
        XCTAssertEqual(c.value, .number(3))
        XCTAssertEqual(c.kind, .count)
        XCTAssertEqual(c.itemName, "Glasses")
        XCTAssertEqual(c.label, "Add 1 to Glasses, 3 of 8")
        XCTAssertEqual(c.goal, 8)
        XCTAssertNil(n.common?.check)
        XCTAssertNil(n.common?.open)
        XCTAssertEqual(c.operation, .add(1))
    }

    func testDecodesSetClearAndTodayOps() throws {
        let set = try XCTUnwrap(try node(
            #"{"type":"Text","text":"x","change":{"store":"mood","item":"m","op":"set","set":"good","value":"good","kind":"choice","itemName":"Mood","label":"Log Good for Mood","optionLabel":"Good"}}"#
        ).common?.change)
        XCTAssertEqual(set.op, .set)
        XCTAssertEqual(set.set, "good")
        XCTAssertEqual(set.value, .string("good"))
        XCTAssertEqual(set.optionLabel, "Good")
        XCTAssertEqual(set.operation, .set("good"))

        let clear = try XCTUnwrap(try node(
            #"{"type":"Text","text":"x","change":{"store":"mood","item":"m","op":"clear","set":null,"value":null,"kind":"choice","itemName":"Mood","label":"Clear Mood"}}"#
        ).common?.change)
        XCTAssertEqual(clear.op, .clear)
        XCTAssertNil(clear.set)
        XCTAssertNil(clear.value)
        XCTAssertEqual(clear.operation, .clear)

        let today = try XCTUnwrap(try node(
            #"{"type":"Text","text":"x","change":{"store":"d","item":"smoke","op":"today","today":true,"value":"2026-12-01","kind":"date","itemName":"Days since smoking","label":"Reset Days since smoking"}}"#
        ).common?.change)
        XCTAssertEqual(today.op, .today)
        XCTAssertEqual(today.kind, .date)
        XCTAssertEqual(today.value, .string("2026-12-01"))
        XCTAssertEqual(today.operation, .today)
    }

    func testRoundTripsThroughEncode() throws {
        let n = try node(#"{"type":"Icon","name":"plus","change":{"store":"w","item":"g","op":"add","add":-1,"value":0,"kind":"count","itemName":"G","label":"Remove 1 from G, 0"}}"#)
        XCTAssertEqual(try JSONDecoder().decode(Node.self, from: JSONEncoder().encode(n)), n)
    }

    func testLossyDecodingStaysTolerant() throws {
        // Extra fields and an unknown kind are ignored; the minimal change still decodes.
        let n = try node(#"{"type":"Text","text":"x","change":{"store":"w","item":"g","op":"add","add":2,"kind":"timer","future":[1],"value":{"x":1}}}"#)
        let c = try XCTUnwrap(n.common?.change)
        XCTAssertEqual(c.operation, .add(2))
        XCTAssertNil(c.kind)
        XCTAssertNil(c.value)
        XCTAssertNil(c.label)
        // A change this build can't read (unknown op) is dropped; the node still decodes and renders as its content.
        let unknown = try node(#"{"type":"Text","text":"x","padding":4,"change":{"store":"w","item":"g","op":"multiply"}}"#)
        XCTAssertNil(unknown.common?.change)
        XCTAssertEqual(unknown.common?.padding, Padding.all(4))
        let broken = try node(#"{"type":"Text","text":"x","change":"nope"}"#)
        XCTAssertNil(broken.common?.change)
    }

    func testAddWithoutAmountHasNoOperation() throws {
        let c = try XCTUnwrap(try node(#"{"type":"Text","text":"x","change":{"store":"w","item":"g","op":"add"}}"#).common?.change)
        XCTAssertNil(c.operation)
        let zero = ChangeAction(store: "w", item: "g", op: .add, add: 0)
        XCTAssertNil(zero.operation)
        XCTAssertNil(ChangeAction(store: "w", item: "g", op: .set).operation)
    }

    func testOperationFromIntentParameters() {
        XCTAssertEqual(ChangeOperation(op: "add", add: 2, set: ""), .add(2))
        XCTAssertEqual(ChangeOperation(op: "add", add: -1, set: ""), .add(-1))
        XCTAssertNil(ChangeOperation(op: "add", add: 0, set: ""))
        XCTAssertEqual(ChangeOperation(op: "set", add: 0, set: "good"), .set("good"))
        XCTAssertNil(ChangeOperation(op: "set", add: 0, set: ""))
        XCTAssertEqual(ChangeOperation(op: "clear", add: 0, set: ""), .clear)
        XCTAssertEqual(ChangeOperation(op: "today", add: 0, set: ""), .today)
        XCTAssertNil(ChangeOperation(op: "nope", add: 0, set: ""))
    }

    // MARK: Strategy

    @MainActor
    final class Recorder { var actions: [ChangeAction] = [] }

    @MainActor
    func testNodeWithChangeInvokesInjectedStrategy() throws {
        let json = #"{"type":"VStack","children":[{"type":"Text","text":"a"},{"type":"Text","text":"b","change":{"store":"w","item":"g","op":"add","add":1,"label":"Add 1 to G, 0"}}]}"#
        let node = try JSONDecoder().decode(Node.self, from: Data(json.utf8))
        let recorder = Recorder()
        let strategy = ChangeStrategy { action, content in
            recorder.actions.append(action)
            return content
        }
        let renderer = ImageRenderer(content: NodeView(node: node).frame(width: 100, height: 100).environment(\.changeStrategy, strategy))
        XCTAssertNotNil(renderer.cgImage)
        XCTAssertEqual(recorder.actions.map(\.item), ["g"])
        XCTAssertEqual(recorder.actions.first?.operation, .add(1))
    }

    @MainActor
    func testHiddenNodeDoesNotInvokeStrategy() {
        let recorder = Recorder()
        let strategy = ChangeStrategy { action, content in recorder.actions.append(action); return content }
        let hidden = Node.text(TextNode(text: "h", common: CommonProps(change: ChangeAction(store: "w", item: "g", op: .today), hidden: true)))
        _ = ImageRenderer(content: NodeView(node: hidden).environment(\.changeStrategy, strategy)).cgImage
        XCTAssertTrue(recorder.actions.isEmpty)
    }

    func testAccessibilityLabelComesFromLabel() {
        XCTAssertEqual(ChangeAction(store: "w", item: "g", op: .add, label: "Add 1 to Glasses, 3 of 8", add: 1).accessibilityLabel, "Add 1 to Glasses, 3 of 8")
        XCTAssertNil(ChangeAction(store: "w", item: "g", op: .add, add: 1).accessibilityLabel)
        XCTAssertNil(ChangeAction(store: "w", item: "g", op: .add, label: "", add: 1).accessibilityLabel)
    }

    // MARK: Request body

    private func json(_ body: ChangeRequestBody) throws -> (text: String, object: [String: Any]) {
        let data = try JSONEncoder().encode(body)
        let text = String(decoding: data, as: UTF8.self)
        return (text, try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any]))
    }

    func testRequestBodyForEachOp() throws {
        func body(_ op: ChangeOperation) -> ChangeRequestBody {
            ChangeRequestBody(definitionId: "wd_1", store: "water", item: "glasses", requestId: "req-1", operation: op)
        }
        let add = try json(body(.add(-2)))
        XCTAssertEqual(add.object["add"] as? Int, -2)
        XCTAssertNil(add.object["set"])
        XCTAssertNil(add.object["today"])
        XCTAssertEqual(add.object["definitionId"] as? String, "wd_1")
        XCTAssertEqual(add.object["store"] as? String, "water")
        XCTAssertEqual(add.object["item"] as? String, "glasses")
        XCTAssertEqual(add.object["requestId"] as? String, "req-1")

        let set = try json(body(.set("good")))
        XCTAssertEqual(set.object["set"] as? String, "good")
        XCTAssertNil(set.object["add"])
        XCTAssertNil(set.object["today"])

        let clear = try json(body(.clear))
        XCTAssertTrue(clear.text.contains(#""set":null"#), clear.text)
        XCTAssertTrue(clear.object["set"] is NSNull)
        XCTAssertNil(clear.object["add"])
        XCTAssertNil(clear.object["today"])

        let today = try json(body(.today))
        XCTAssertEqual(today.object["today"] as? Bool, true)
        XCTAssertNil(today.object["add"])
        XCTAssertNil(today.object["set"])
        XCTAssertFalse(today.text.contains("null"))
    }

    func testRequestIDsAreFreshAndValid() {
        let a = ChangeRequestID.make(), b = ChangeRequestID.make()
        XCTAssertNotEqual(a, b)
        for id in [a, b] {
            XCTAssertTrue((1...64).contains(id.count))
            XCTAssertTrue(id.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }, id)
        }
    }

    // MARK: Wording (S5)

    func testValueSetActivityWording() {
        let now = ISODate.parse("2026-12-19T12:00:00Z")!
        func text(_ kind: ActivityEvent.Kind) -> String {
            ActivityEvent(at: "2026-12-19T10:00:00Z", kind: kind, thisDevice: true).text(now: now, calendar: utc())
        }
        func set(_ item: String, _ name: String?, _ kind: ChangeKind?, _ value: ChangeValue?, label: String? = nil, day: String?, today: Bool? = nil) -> ActivityEvent.Kind {
            .valueSet(store: "s", item: item, itemName: name, kind: kind, value: value, optionLabel: label, day: day, today: today)
        }
        // The server's `today` (the user's day, in the profile's time zone) wins over the device calendar.
        XCTAssertEqual(text(set("glasses", "Glasses", .count, .number(3), day: "2026-12-18", today: true)), "Glasses: 3 today")
        XCTAssertEqual(text(set("glasses", "Glasses", .count, .number(3), day: "2026-12-19", today: false)), "Glasses: 3 on Dec 19")
        XCTAssertEqual(text(set("glasses", "Glasses", .count, .number(3), day: "2026-12-19")), "Glasses: 3 today")
        XCTAssertEqual(text(set("glasses", "Glasses", .count, .number(3), day: "2026-12-18")), "Glasses: 3 on Dec 18")
        XCTAssertEqual(text(set("glasses", "Glasses", .count, .number(3), day: "2025-12-18")), "Glasses: 3 on Dec 18, 2025")
        XCTAssertEqual(text(set("glasses", nil, .count, .number(0), day: "2026-12-19")), "glasses: 0 today")
        XCTAssertEqual(text(set("mood", "Mood", .choice, .string("good"), label: "Good", day: "2026-12-19")), "Mood: Good")
        XCTAssertEqual(text(set("mood", "Mood", .choice, .string("good"), day: "2026-12-19")), "Mood: good")
        XCTAssertEqual(text(set("mood", "Mood", .choice, nil, day: "2026-12-19")), "Mood: cleared")
        XCTAssertEqual(text(set("smoke", "Days since smoking", .date, .string("2026-12-19"), day: "")), "Days since smoking: reset to Dec 19")
        XCTAssertEqual(text(set("smoke", "Days since smoking", .date, .string("2025-03-02"), day: "")), "Days since smoking: reset to Mar 2, 2025")
        XCTAssertEqual(text(set("smoke", "Days since smoking", .date, nil, day: "")), "Days since smoking: cleared")
    }

    func testDecodesValueSetActivity() throws {
        let json = """
        [{"at":"2026-12-19T10:00:00Z","type":"value.set","thisDevice":true,
          "detail":{"store":"water","item":"glasses","itemName":"Glasses","kind":"count","value":3,"day":"2026-12-19","today":true}},
         {"at":"2026-12-19T09:00:00Z","type":"value.set",
          "detail":{"store":"mood","item":"m","kind":"choice","value":null,"day":"2026-12-19"}},
         {"at":"2026-12-19T08:00:00Z","type":"value.set",
          "detail":{"store":"mood","item":"m","itemName":"Mood","kind":"choice","value":"good","optionLabel":"Good","day":"2026-12-19"}},
         {"at":"2026-12-19T07:00:00Z","type":"value.set","detail":{"store":"d","item":"s","kind":"date","value":"2026-12-19","day":""}},
         {"at":"2026-12-19T06:00:00Z","type":"value.set","detail":{"kind":"count","value":1}},
         {"at":"2026-12-19T05:00:00Z","type":"value.future"}]
        """
        let events = try JSONDecoder().decode(ActivityList.self, from: Data(json.utf8)).events
        XCTAssertEqual(events.map(\.kind), [
            .valueSet(store: "water", item: "glasses", itemName: "Glasses", kind: .count, value: .number(3), optionLabel: nil, day: "2026-12-19", today: true),
            .valueSet(store: "mood", item: "m", itemName: nil, kind: .choice, value: nil, optionLabel: nil, day: "2026-12-19"),
            .valueSet(store: "mood", item: "m", itemName: "Mood", kind: .choice, value: .string("good"), optionLabel: "Good", day: "2026-12-19"),
            .valueSet(store: "d", item: "s", itemName: nil, kind: .date, value: .string("2026-12-19"), optionLabel: nil, day: ""),
        ])
    }

    func testValuesPermissionAndStoresData() throws {
        XCTAssertEqual(AppPermission.values.text, "Saves what you log")
        let json = """
        {"id":"wd_1","name":"Water","version":2,"families":["systemSmall"],"screens":[],
         "permissions":[{"kind":"values"},{"kind":"future"}],
         "data":{"lists":[],"stores":[{"id":"water","items":1,"entries":42,"since":"2026-11-02"},{"id":"mood","items":2,"entries":0},{"bad":true}]}}
        """
        let info = try JSONDecoder().decode(AppInfo.self, from: Data(json.utf8))
        XCTAssertEqual(info.permissions, [.values])
        XCTAssertEqual(info.data.stores, [
            AppDataStore(id: "water", items: 1, entries: 42, since: "2026-11-02"),
            AppDataStore(id: "mood", items: 2, entries: 0, since: nil),
        ])
        // An older server without `stores` still decodes.
        let old = try JSONDecoder().decode(AppInfo.self, from: Data(#"{"id":"a","name":"A","version":1,"data":{"lists":[]}}"#.utf8))
        XCTAssertEqual(old.data.stores, [])
    }

    func testStoreDataWording() {
        let now = ISODate.parse("2026-12-19T00:00:00Z")!
        XCTAssertEqual(AppDataStore(id: "water", items: 1, entries: 42, since: "2026-11-02").text(now: now, calendar: utc()), "Water: 1 item, 42 entries since Nov 2")
        XCTAssertEqual(AppDataStore(id: "my_log", items: 3, entries: 1, since: "2025-11-02").text(now: now, calendar: utc()), "My log: 3 items, 1 entry since Nov 2, 2025")
        XCTAssertEqual(AppDataStore(id: "water", items: 2, entries: 0).text(now: now, calendar: utc()), "Water: 2 items, 0 entries")
    }
}

final class APIClientChangeTests: XCTestCase {
    private func client(token: String? = "tok123") -> APIClient {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        return APIClient(baseURL: URL(string: "http://localhost:8787")!, token: token, session: URLSession(configuration: config))
    }

    func testChangePostsBodyAndDecodesCountResult() async throws {
        StubURLProtocol.install { _ in (200, [:], Data(#"{"value":4,"day":"2026-12-19"}"#.utf8)) }
        let result = try await client().change(definitionId: "wd_1", store: "water", item: "glasses", requestId: "r1", operation: .add(1))
        XCTAssertEqual(result, ChangeResult(value: .number(4), day: "2026-12-19"))
        let req = try XCTUnwrap(StubURLProtocol.seen.last)
        XCTAssertEqual(req.httpMethod, "POST")
        XCTAssertEqual(req.url?.absoluteString, "http://localhost:8787/v1/device/values")
        XCTAssertEqual(req.value(forHTTPHeaderField: "Authorization"), "Bearer tok123")
        XCTAssertEqual(req.value(forHTTPHeaderField: "Content-Type"), "application/json")
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(bodyData(of: req))) as? [String: Any])
        XCTAssertEqual(body["add"] as? Int, 1)
        XCTAssertEqual(body["requestId"] as? String, "r1")
        XCTAssertEqual(body["definitionId"] as? String, "wd_1")
    }

    func testClearSendsExplicitNullAndDecodesNullValue() async throws {
        StubURLProtocol.install { _ in (200, [:], Data(#"{"value":null,"day":"2026-12-19"}"#.utf8)) }
        let result = try await client().change(definitionId: "wd_1", store: "mood", item: "m", requestId: "r2", operation: .clear)
        XCTAssertEqual(result, ChangeResult(value: nil, day: "2026-12-19"))
        let raw = String(decoding: try XCTUnwrap(bodyData(of: XCTUnwrap(StubURLProtocol.seen.last))), as: UTF8.self)
        XCTAssertTrue(raw.contains(#""set":null"#), raw)
    }

    func testChoiceAndDateResults() async throws {
        StubURLProtocol.install { _ in (200, [:], Data(#"{"value":"good","day":"2026-12-19"}"#.utf8)) }
        let choice = try await client().change(definitionId: "wd_1", store: "mood", item: "m", requestId: "r3", operation: .set("good"))
        XCTAssertEqual(choice.value, .string("good"))
        StubURLProtocol.install { _ in (200, [:], Data(#"{"value":"2026-12-19","day":""}"#.utf8)) }
        let date = try await client().change(definitionId: "wd_1", store: "d", item: "s", requestId: "r4", operation: .today)
        XCTAssertEqual(date, ChangeResult(value: .string("2026-12-19"), day: ""))
    }

    func testChangeErrorsMapLikeCheck() async {
        StubURLProtocol.install { _ in (404, [:], Data(#"{"error":"not_found"}"#.utf8)) }
        do {
            _ = try await client().change(definitionId: "wd_1", store: "w", item: "x", requestId: "r", operation: .add(1))
            XCTFail("should throw")
        } catch let e as APIError {
            guard case .notFound = e else { return XCTFail("got \(e)") }
        } catch { XCTFail("\(error)") }

        StubURLProtocol.install { _ in (401, [:], Data(#"{"error":"revoked"}"#.utf8)) }
        do {
            _ = try await client().change(definitionId: "wd_1", store: "w", item: "x", requestId: "r", operation: .add(1))
            XCTFail("should throw")
        } catch let e as APIError {
            guard case .revoked = e else { return XCTFail("got \(e)") }
        } catch { XCTFail("\(error)") }

        StubURLProtocol.install { _ in (400, [:], Data(#"{"error":"invalid_change"}"#.utf8)) }
        do {
            _ = try await client().change(definitionId: "wd_1", store: "w", item: "x", requestId: "r", operation: .today)
            XCTFail("should throw")
        } catch let e as APIError {
            guard case .http(let status, let code, _) = e else { return XCTFail("got \(e)") }
            XCTAssertEqual(status, 400)
            XCTAssertEqual(code, "invalid_change")
        } catch { XCTFail("\(error)") }
    }
}
