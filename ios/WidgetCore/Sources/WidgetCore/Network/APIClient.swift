import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

// Device API client. Contract: docs/api.md ("Device endpoints").

public enum APIError: Error, Sendable {
    /// 401 — the credential was revoked (or is unknown). Callers wipe credentials + cache.
    case revoked
    /// 400 {"error":"invalid_code"} from /pair.
    case invalidCode
    /// 404 {"error":"not_found"}: definition unpublished or family not defined.
    case notFound
    case http(status: Int, code: String?, message: String?)
    case transport(any Error)
    case decoding(any Error)
    case invalidResponse
    case notPaired
}

extension APIError: LocalizedError {
    public var errorDescription: String? {
        switch self {
        case .revoked: "This device was unpaired. Pair it again."
        case .invalidCode: "That pairing code is invalid, expired or already used."
        case .notFound: "Not found (unpublished, or the size isn't defined)."
        case .http(let status, let code, let message): "Server error \(status)\(code.map { " (\($0))" } ?? "")\(message.map { ": \($0)" } ?? "")"
        case .transport(let e): "Network error: \(e.localizedDescription)"
        case .decoding(let e): "Unexpected response: \(e.localizedDescription)"
        case .invalidResponse: "Unexpected response from the server."
        case .notPaired: "This device isn't paired."
        }
    }
}

public enum APNsEnvironment: String, Codable, Sendable { case sandbox, production }
public enum PushTokenKind: String, Codable, Sendable { case widget, apns }

public struct PairRequest: Codable, Equatable, Sendable {
    public var code: String
    public var name: String
    public var model: String
    public var osVersion: String
    public var appVersion: String
    public var locale: String
    public var timeZone: String

    public init(code: String, name: String, model: String, osVersion: String, appVersion: String, locale: String, timeZone: String) {
        self.code = code; self.name = name; self.model = model; self.osVersion = osVersion
        self.appVersion = appVersion; self.locale = locale; self.timeZone = timeZone
    }
}

public struct PairResponse: Codable, Equatable, Sendable {
    public var deviceId: String
    public var token: String
}

public struct MeResponse: Codable, Equatable, Sendable {
    public var deviceId: String
    public var userId: String
    public var name: String
    public var pairedAt: String
}

public enum SnapshotResult: Sendable {
    case modified(Snapshot, etag: String?)
    /// 304 (or 204): keep the cached snapshot.
    case notModified
}

public struct APIClient: Sendable {
    public let baseURL: URL
    public let token: String?
    private let session: URLSession

    /// Short timeouts: extension timeline requests have a small time budget.
    public static let defaultSession: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 15
        config.timeoutIntervalForResource = 30
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: config)
    }()

    public init(baseURL: URL, token: String? = nil, session: URLSession = APIClient.defaultSession) {
        self.baseURL = baseURL
        self.token = token
        self.session = session
    }

    public init(credentials: Credentials, session: URLSession = APIClient.defaultSession) throws {
        guard let url = URL(string: credentials.apiBaseURL) else { throw APIError.notPaired }
        self.init(baseURL: url, token: credentials.token, session: session)
    }

    // MARK: Endpoints

    public func pair(_ request: PairRequest) async throws -> PairResponse {
        try await decode(PairResponse.self, from: send(method: "POST", path: "v1/device/pair", body: request, authenticated: false))
    }

    public func me() async throws -> MeResponse {
        try await decode(MeResponse.self, from: send(method: "GET", path: "v1/device/me"))
    }

    public func registerToken(kind: PushTokenKind, token: String, environment: APNsEnvironment) async throws {
        struct Body: Encodable { let kind: PushTokenKind; let token: String; let environment: APNsEnvironment }
        _ = try await send(method: "POST", path: "v1/device/tokens", body: Body(kind: kind, token: token, environment: environment))
    }

    public func unpair() async throws {
        _ = try await send(method: "DELETE", path: "v1/device")
    }

    public func definitions() async throws -> [DefinitionSummary] {
        try await decode([DefinitionSummary].self, from: send(method: "GET", path: "v1/device/definitions"))
    }

    /// GET /v1/device/apps/:definitionId: version, screens, permissions and stored data. 404 → `.notFound`.
    public func appInfo(definitionId: String) async throws -> AppInfo {
        try await decode(AppInfo.self, from: send(method: "GET", path: "v1/device/apps/\(definitionId)"))
    }

    /// GET /v1/device/apps/:definitionId/activity?limit=N, newest first. `limit` is clamped to the API's 1…200;
    /// event types this build doesn't know are skipped.
    public func activity(definitionId: String, limit: Int = 50) async throws -> [ActivityEvent] {
        let clamped = min(max(limit, 1), 200)
        let result = try await send(
            method: "GET", path: "v1/device/apps/\(definitionId)/activity",
            query: [URLQueryItem(name: "limit", value: String(clamped))]
        )
        return try decode(ActivityList.self, from: result).events
    }

    public func registerInstance(definitionId: String, family: Family) async throws {
        struct Body: Encodable { let definitionId: String; let family: Family }
        _ = try await send(method: "POST", path: "v1/device/instances", body: Body(definitionId: definitionId, family: family))
    }

    /// GET /v1/device/snapshots/:definitionId?family= with If-None-Match. The server also registers the
    /// instance implicitly, so the extension doesn't need a separate /instances call.
    public func snapshot(definitionId: String, family: Family, etag: String? = nil) async throws -> SnapshotResult {
        var headers: [String: String] = [:]
        if let etag { headers["If-None-Match"] = etag }
        let (data, response) = try await send(
            method: "GET", path: "v1/device/snapshots/\(definitionId)",
            query: [URLQueryItem(name: "family", value: family.rawValue)], headers: headers
        )
        if response.statusCode == 304 || response.statusCode == 204 { return .notModified }
        let snapshot = try decode(Snapshot.self, from: (data, response))
        return .modified(snapshot, etag: response.value(forHTTPHeaderField: "ETag"))
    }

    /// GET /v1/device/screens/:definitionId/:screen?params=<URL-encoded JSON>. Always fresh (no ETag). 404 → `.notFound`.
    public func screen(definitionId: String, screen: String, params: [String: ScalarValue] = [:]) async throws -> ScreenSnapshot {
        let result = try await send(
            method: "GET", path: "v1/device/screens/\(definitionId)/\(screen)",
            query: [URLQueryItem(name: "params", value: OpenLink.paramsJSON(params))]
        )
        return try decode(ScreenSnapshot.self, from: result)
    }

    /// POST /v1/device/checks: sets (`done: true`) or clears today's check-in of `item` in the built-in list `list`.
    /// The caller sends the wanted state (`!current`), so a retry or double tap can't flip it twice. The server re-resolves
    /// the snapshots before answering, so the next snapshot GET already shows the new state. Non-2xx throws (401 → `.revoked`,
    /// 404 → `.notFound`); nothing is stored locally here.
    /// `requestId` (reused on a retry) and `day` (the tap's day in the snapshot's time zone) are optional.
    public func check(
        definitionId: String, list: String, item: String, done: Bool, requestId: String? = nil, day: String? = nil
    ) async throws -> CheckResult {
        let body = CheckRequestBody(definitionId: definitionId, list: list, item: item, done: done, requestId: requestId, day: day)
        return try await decode(CheckResult.self, from: send(method: "POST", path: "v1/device/checks", body: body))
    }

    /// POST /v1/device/values: changes one item of a built-in store (`add`, `set`, clear or `today`) and answers the stored
    /// value and day. `add` isn't idempotent, so the caller passes a `requestId` that stays the same if the tap is retried
    /// (`ChangeRequestID.make()` per tap). A clear is sent as the explicit `"set":null`. Non-2xx throws (401 → `.revoked`,
    /// 404 → `.notFound`, 400 → `.http`); nothing is stored locally here.
    /// `day`: the tap's day in the snapshot's time zone (nil sends none, and the server uses its today).
    public func change(
        definitionId: String, store: String, item: String, requestId: String, operation: ChangeOperation, day: String? = nil
    ) async throws -> ChangeResult {
        let body = ChangeRequestBody(
            definitionId: definitionId, store: store, item: item, requestId: requestId, operation: operation, day: day
        )
        return try await decode(ChangeResult.self, from: send(method: "POST", path: "v1/device/values", body: body))
    }

    /// POST /v1/device/undo: puts back the value before the request `requestId` changed it. 404 → `.notFound` (the server
    /// never saw that id), 409 `changed_since` / `too_late` → `.http`.
    public func undo(definitionId: String, requestId: String) async throws -> UndoResult {
        let body = UndoRequestBody(definitionId: definitionId, requestId: requestId)
        return try await decode(UndoResult.self, from: send(method: "POST", path: "v1/device/undo", body: body))
    }

    /// Sends a queued entry as it was stored (its body already has `requestId` and `day`). Sending it twice is safe.
    public func deliver(_ tap: QueuedTap) async throws {
        let path: String
        switch tap.kind {
        case .change: path = "v1/device/values"
        case .check: path = "v1/device/checks"
        case .undo: path = "v1/device/undo"
        }
        _ = try await send(method: "POST", path: path, rawBody: Data(tap.body.utf8))
    }

    // MARK: Plumbing

    func makeRequest(
        method: String, path: String, query: [URLQueryItem] = [], body: (any Encodable)? = nil,
        headers: [String: String] = [:], authenticated: Bool = true, rawBody: Data? = nil
    ) throws -> URLRequest {
        var url = baseURL
        for component in path.split(separator: "/") { url.appendPathComponent(String(component)) }
        if !query.isEmpty {
            guard var comps = URLComponents(url: url, resolvingAgainstBaseURL: false) else { throw APIError.invalidResponse }
            // Strict encoding (JSON braces, quotes, colons and unicode included), never `+` for spaces.
            comps.percentEncodedQuery = query
                .map { "\(OpenLink.percentEncode($0.name))=\(OpenLink.percentEncode($0.value ?? ""))" }
                .joined(separator: "&")
            guard let withQuery = comps.url else { throw APIError.invalidResponse }
            url = withQuery
        }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if authenticated {
            guard let token else { throw APIError.notPaired }
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        for (k, v) in headers { request.setValue(v, forHTTPHeaderField: k) }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(AnyEncodable(body))
        } else if let rawBody {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = rawBody
        }
        return request
    }

    @discardableResult
    private func send(
        method: String, path: String, query: [URLQueryItem] = [], body: (any Encodable)? = nil,
        headers: [String: String] = [:], authenticated: Bool = true, rawBody: Data? = nil
    ) async throws -> (Data, HTTPURLResponse) {
        let request = try makeRequest(
            method: method, path: path, query: query, body: body, headers: headers, authenticated: authenticated, rawBody: rawBody
        )
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw APIError.transport(error)
        }
        guard let http = response as? HTTPURLResponse else { throw APIError.invalidResponse }
        switch http.statusCode {
        case 200..<300, 304:
            return (data, http)
        default:
            throw Self.error(status: http.statusCode, data: data, authenticated: authenticated)
        }
    }

    static func error(status: Int, data: Data, authenticated: Bool) -> APIError {
        struct Body: Decodable { let error: String?; let message: String? }
        let body = try? JSONDecoder().decode(Body.self, from: data)
        switch (status, body?.error) {
        case (401, _) where authenticated: return .revoked
        case (400, "invalid_code"): return .invalidCode
        case (404, _): return .notFound
        default: return .http(status: status, code: body?.error, message: body?.message)
        }
    }

    private func decode<T: Decodable>(_ type: T.Type, from result: (Data, HTTPURLResponse)) throws -> T {
        do {
            return try JSONDecoder().decode(type, from: result.0)
        } catch {
            throw APIError.decoding(error)
        }
    }
}

private struct AnyEncodable: Encodable {
    let value: any Encodable
    init(_ value: any Encodable) { self.value = value }
    func encode(to encoder: Encoder) throws { try value.encode(to: encoder) }
}
