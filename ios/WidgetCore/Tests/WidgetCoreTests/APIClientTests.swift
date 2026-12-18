import XCTest
@testable import WidgetCore

/// URLProtocol stub. Tests in this file run serially, so a locked static handler is enough.
final class StubURLProtocol: URLProtocol, @unchecked Sendable {
    typealias Handler = @Sendable (URLRequest) -> (status: Int, headers: [String: String], body: Data)
    nonisolated(unsafe) private static var handler: Handler?
    nonisolated(unsafe) private static var requests: [URLRequest] = []
    private static let lock = NSLock()

    static func install(_ h: @escaping Handler) {
        lock.withLock { handler = h; requests = [] }
    }
    static var seen: [URLRequest] { lock.withLock { requests } }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let h = Self.lock.withLock { () -> Handler? in Self.requests.append(request); return Self.handler }
        guard let h else { client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse)); return }
        let r = h(request)
        let response = HTTPURLResponse(url: request.url!, statusCode: r.status, httpVersion: "HTTP/1.1", headerFields: r.headers)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: r.body)
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

func bodyData(of request: URLRequest) -> Data? {
    if let b = request.httpBody { return b }
    guard let stream = request.httpBodyStream else { return nil }
    stream.open(); defer { stream.close() }
    var data = Data()
    var buf = [UInt8](repeating: 0, count: 4096)
    while stream.hasBytesAvailable {
        let n = stream.read(&buf, maxLength: buf.count)
        if n <= 0 { break }
        data.append(buf, count: n)
    }
    return data
}

final class APIClientTests: XCTestCase {
    private func client(token: String? = "tok123") -> APIClient {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        return APIClient(baseURL: URL(string: "http://localhost:8787")!, token: token, session: URLSession(configuration: config))
    }

    private func fixtureData() throws -> Data {
        try Data(contentsOf: Repo.fixturesDir.appendingPathComponent("bookings-small.json"))
    }

    func testSnapshotRequestAndETag() async throws {
        let body = try fixtureData()
        StubURLProtocol.install { _ in (200, ["ETag": "\"abc\""], body) }
        let result = try await client().snapshot(definitionId: "wd_fixture_bookings", family: .systemSmall)
        guard case .modified(let snapshot, let etag) = result else { return XCTFail("expected modified") }
        XCTAssertEqual(etag, "\"abc\"")
        XCTAssertEqual(snapshot.definitionId, "wd_fixture_bookings")

        let req = try XCTUnwrap(StubURLProtocol.seen.last)
        XCTAssertEqual(req.httpMethod, "GET")
        XCTAssertEqual(req.url?.absoluteString, "http://localhost:8787/v1/device/snapshots/wd_fixture_bookings?family=systemSmall")
        XCTAssertEqual(req.value(forHTTPHeaderField: "Authorization"), "Bearer tok123")
        XCTAssertNil(req.value(forHTTPHeaderField: "If-None-Match"))
    }

    func testSnapshot304IsNotModifiedAndSendsIfNoneMatch() async throws {
        StubURLProtocol.install { _ in (304, [:], Data()) }
        let result = try await client().snapshot(definitionId: "wd_1", family: .systemMedium, etag: "\"abc\"")
        guard case .notModified = result else { return XCTFail("expected notModified") }
        XCTAssertEqual(StubURLProtocol.seen.last?.value(forHTTPHeaderField: "If-None-Match"), "\"abc\"")
    }

    func testSnapshot204IsNotModified() async throws {
        StubURLProtocol.install { _ in (204, [:], Data()) }
        guard case .notModified = try await client().snapshot(definitionId: "wd_1", family: .systemSmall) else {
            return XCTFail("expected notModified")
        }
    }

    func test401RevokedMapsToRevoked() async {
        StubURLProtocol.install { _ in (401, [:], Data(#"{"error":"revoked","message":"gone"}"#.utf8)) }
        do {
            _ = try await client().definitions()
            XCTFail("should throw")
        } catch let e as APIError {
            guard case .revoked = e else { return XCTFail("got \(e)") }
        } catch { XCTFail("\(error)") }
    }

    func testSnapshot404IsNotFound() async {
        StubURLProtocol.install { _ in (404, [:], Data(#"{"error":"not_found"}"#.utf8)) }
        do {
            _ = try await client().snapshot(definitionId: "nope", family: .systemLarge)
            XCTFail("should throw")
        } catch let e as APIError {
            guard case .notFound = e else { return XCTFail("got \(e)") }
        } catch { XCTFail("\(error)") }
    }

    func testPairBuildsRequestWithoutAuthAndDecodes() async throws {
        StubURLProtocol.install { _ in (201, [:], Data(#"{"deviceId":"dev_1","token":"secret"}"#.utf8)) }
        let req = PairRequest(
            code: "ABCD2345", name: "iPhone", model: "iPhone15,2", osVersion: "18.5",
            appVersion: "1.0 (1)", locale: "en_US", timeZone: "Europe/Madrid"
        )
        let res = try await client(token: nil).pair(req)
        XCTAssertEqual(res, PairResponse(deviceId: "dev_1", token: "secret"))

        let seen = try XCTUnwrap(StubURLProtocol.seen.last)
        XCTAssertEqual(seen.httpMethod, "POST")
        XCTAssertEqual(seen.url?.path, "/v1/device/pair")
        XCTAssertNil(seen.value(forHTTPHeaderField: "Authorization"))
        XCTAssertEqual(seen.value(forHTTPHeaderField: "Content-Type"), "application/json")
        let json = try JSONSerialization.jsonObject(with: XCTUnwrap(bodyData(of: seen))) as? [String: String]
        XCTAssertEqual(json?["code"], "ABCD2345")
        XCTAssertEqual(json?["timeZone"], "Europe/Madrid")
        XCTAssertEqual(json?["osVersion"], "18.5")
        XCTAssertEqual(json?.count, 7)
    }

    func testPairInvalidCode() async {
        StubURLProtocol.install { _ in (400, [:], Data(#"{"error":"invalid_code","message":"bad"}"#.utf8)) }
        do {
            _ = try await client(token: nil).pair(PairRequest(code: "x", name: "", model: "", osVersion: "", appVersion: "", locale: "", timeZone: ""))
            XCTFail("should throw")
        } catch let e as APIError {
            guard case .invalidCode = e else { return XCTFail("got \(e)") }
        } catch { XCTFail("\(error)") }
    }

    func testRegisterTokenBody() async throws {
        StubURLProtocol.install { _ in (204, [:], Data()) }
        try await client().registerToken(kind: .widget, token: "deadbeef", environment: .sandbox)
        let seen = try XCTUnwrap(StubURLProtocol.seen.last)
        XCTAssertEqual(seen.url?.path, "/v1/device/tokens")
        let json = try JSONSerialization.jsonObject(with: XCTUnwrap(bodyData(of: seen))) as? [String: String]
        XCTAssertEqual(json, ["kind": "widget", "token": "deadbeef", "environment": "sandbox"])
    }

    func testDefinitionsInstancesMeUnpairRequests() async throws {
        StubURLProtocol.install { req in
            switch req.url?.path {
            case "/v1/device/definitions":
                return (200, [:], Data(#"[{"id":"wd_1","name":"A","version":1,"families":["systemSmall"]}]"#.utf8))
            case "/v1/device/me":
                return (200, [:], Data(#"{"deviceId":"d","userId":"u","name":"n","pairedAt":"2026-01-01T00:00:00Z"}"#.utf8))
            default:
                return (204, [:], Data())
            }
        }
        let c = client()
        let defs = try await c.definitions()
        XCTAssertEqual(defs.first?.id, "wd_1")
        let me = try await c.me()
        XCTAssertEqual(me.deviceId, "d")
        try await c.registerInstance(definitionId: "wd_1", family: .systemSmall)
        try await c.unpair()

        let seen = StubURLProtocol.seen
        XCTAssertEqual(seen.map { "\($0.httpMethod ?? "") \($0.url?.path ?? "")" }, [
            "GET /v1/device/definitions", "GET /v1/device/me", "POST /v1/device/instances", "DELETE /v1/device",
        ])
        let instance = try XCTUnwrap(bodyData(of: seen[2]))
        XCTAssertEqual(try JSONSerialization.jsonObject(with: instance) as? [String: String], ["definitionId": "wd_1", "family": "systemSmall"])
    }

    func testMissingTokenThrowsNotPaired() async {
        do {
            _ = try await client(token: nil).me()
            XCTFail("should throw")
        } catch let e as APIError {
            guard case .notPaired = e else { return XCTFail("got \(e)") }
        } catch { XCTFail("\(error)") }
    }

    func testBaseURLWithPathPrefix() throws {
        let c = APIClient(baseURL: URL(string: "https://example.com/api")!, token: "t")
        let r = try c.makeRequest(method: "GET", path: "v1/device/me")
        XCTAssertEqual(r.url?.absoluteString, "https://example.com/api/v1/device/me")
    }

    func testScreenRequestEncodesParams() async throws {
        let body = try Data(contentsOf: Repo.screensDir.appendingPathComponent("article.json"))
        StubURLProtocol.install { _ in (200, [:], body) }
        let screen = try await client().screen(definitionId: "wd_fixture_news", screen: "article", params: ["id": .string("n1")])
        XCTAssertEqual(screen.screen, "article")
        XCTAssertEqual(screen.params, ["id": .string("n1")])
        XCTAssertEqual(screen.title, "City")

        let req = try XCTUnwrap(StubURLProtocol.seen.last)
        XCTAssertEqual(req.httpMethod, "GET")
        XCTAssertEqual(
            req.url?.absoluteString,
            "http://localhost:8787/v1/device/screens/wd_fixture_news/article?params=%7B%22id%22%3A%22n1%22%7D"
        )
        XCTAssertEqual(req.value(forHTTPHeaderField: "Authorization"), "Bearer tok123")
        XCTAssertNil(req.value(forHTTPHeaderField: "If-None-Match"))
    }

    func testScreenParamsKeepTypesAndSpaces() async throws {
        let body = try Data(contentsOf: Repo.screensDir.appendingPathComponent("article.json"))
        StubURLProtocol.install { _ in (200, [:], body) }
        _ = try await client().screen(definitionId: "wd_1", screen: "s", params: ["q": .string("a b")])
        XCTAssertEqual(
            StubURLProtocol.seen.last?.url?.query,
            "params=%7B%22q%22%3A%22a%20b%22%7D"
        )
    }

    func testScreen404IsNotFoundAnd401Revoked() async {
        StubURLProtocol.install { _ in (404, [:], Data(#"{"error":"not_found"}"#.utf8)) }
        do {
            _ = try await client().screen(definitionId: "wd_1", screen: "nope")
            XCTFail("should throw")
        } catch let e as APIError {
            guard case .notFound = e else { return XCTFail("got \(e)") }
        } catch { XCTFail("\(error)") }

        StubURLProtocol.install { _ in (401, [:], Data(#"{"error":"revoked"}"#.utf8)) }
        do {
            _ = try await client().screen(definitionId: "wd_1", screen: "article")
            XCTFail("should throw")
        } catch let e as APIError {
            guard case .revoked = e else { return XCTFail("got \(e)") }
        } catch { XCTFail("\(error)") }
    }
}
