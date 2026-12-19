import Foundation

/// A JSON scalar (string, number or boolean). Params keep their JSON type end to end so a screen
/// resolves exactly what the widget showed (a number stays a number).
public enum ScalarValue: Equatable, Hashable, Sendable, Codable {
    case string(String)
    case number(Double)
    case bool(Bool)

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let b = try? c.decode(Bool.self) {
            self = .bool(b)
        } else if let n = try? c.decode(Double.self) {
            self = .number(n)
        } else if let s = try? c.decode(String.self) {
            self = .string(s)
        } else {
            throw DecodingError.dataCorruptedError(in: c, debugDescription: "expected a string, number or boolean")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .string(let s): try c.encode(s)
        case .number(let n): try c.encode(n)
        case .bool(let b): try c.encode(b)
        }
    }
}

/// `open: { screen, params? }` (OpenAction in types.ts).
public struct OpenAction: Equatable, Hashable, Sendable, Codable {
    public var screen: String
    public var params: [String: ScalarValue]

    public init(screen: String, params: [String: ScalarValue] = [:]) {
        self.screen = screen; self.params = params
    }

    private enum Keys: String, CodingKey { case screen, params }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        screen = try c.decode(String.self, forKey: .screen)
        params = try c.decodeIfPresent([String: ScalarValue].self, forKey: .params) ?? [:]
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(screen, forKey: .screen)
        if !params.isEmpty { try c.encode(params, forKey: .params) }
    }
}

/// A resolved full screen for one definition, screen and set of params (ScreenSnapshot in types.ts).
public struct ScreenSnapshot: Equatable, Sendable, Codable {
    public var schemaVersion: Int
    public var definitionId: String
    public var version: Int
    public var screen: String
    public var params: [String: ScalarValue]
    public var title: String?
    public var generatedAt: String
    public var hash: String
    public var root: Node
    public var background: WidgetColor?
    /// The user's local day this screen was resolved for (`YYYY-MM-DD`, in `timeZone`); absent on older servers.
    public var day: String?
    public var timeZone: String?
    /// The resolved root after one tap, by the action's `variant` key.
    public var variants: [String: SnapshotVariant]?

    public init(
        schemaVersion: Int = 1, definitionId: String, version: Int, screen: String,
        params: [String: ScalarValue] = [:], title: String? = nil, generatedAt: String, hash: String,
        root: Node, background: WidgetColor? = nil,
        day: String? = nil, timeZone: String? = nil, variants: [String: SnapshotVariant]? = nil
    ) {
        self.schemaVersion = schemaVersion; self.definitionId = definitionId; self.version = version
        self.screen = screen; self.params = params; self.title = title; self.generatedAt = generatedAt
        self.hash = hash; self.root = root; self.background = background
        self.day = day; self.timeZone = timeZone; self.variants = variants
    }

    private enum Keys: String, CodingKey {
        case schemaVersion, definitionId, version, screen, params, title, generatedAt, hash, root, background
        case day, timeZone, variants
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        schemaVersion = try c.decode(Int.self, forKey: .schemaVersion)
        definitionId = try c.decode(String.self, forKey: .definitionId)
        version = try c.decode(Int.self, forKey: .version)
        screen = try c.decode(String.self, forKey: .screen)
        params = try c.decodeIfPresent([String: ScalarValue].self, forKey: .params) ?? [:]
        title = try c.decodeIfPresent(String.self, forKey: .title)
        generatedAt = try c.decode(String.self, forKey: .generatedAt)
        hash = try c.decode(String.self, forKey: .hash)
        root = try c.decode(Node.self, forKey: .root)
        background = try c.decodeIfPresent(WidgetColor.self, forKey: .background)
        day = (try? c.decodeIfPresent(String.self, forKey: .day)) ?? nil
        timeZone = (try? c.decodeIfPresent(String.self, forKey: .timeZone)) ?? nil
        variants = SnapshotVariant.decodeLossy(from: c, forKey: .variants)
    }

    public var isSupported: Bool { schemaVersion <= maxSupportedSchemaVersion }
}

/// Where a tap on a widget node lands: `widgfred://open?definition=&screen=&params=` (links.ts).
public struct OpenTarget: Equatable, Hashable, Sendable {
    public var definitionId: String
    public var screen: String
    public var params: [String: ScalarValue]

    public init(definitionId: String, screen: String, params: [String: ScalarValue] = [:]) {
        self.definitionId = definitionId; self.screen = screen; self.params = params
    }

    public var action: OpenAction { OpenAction(screen: screen, params: params) }
}

/// Builds and parses the deep link of packages/schema/src/links.ts.
///
/// Building mirrors `openUrl`: `URLSearchParams` rules (application/x-www-form-urlencoded: only
/// `A-Za-z0-9*-._` stay literal, space → `+`, everything else `%XX` over UTF-8). Params are JSON with sorted keys
/// (JS keeps insertion order; both decode to the same object). Parsing mirrors `parseOpenUrl` and accepts `+` and `%20`.
public enum OpenLink {
    public static let scheme = "widgfred"
    public static let host = "open"

    public static func url(_ definitionId: String, _ open: OpenAction) -> URL {
        let query = [
            ("definition", definitionId), ("screen", open.screen), ("params", paramsJSON(open.params)),
        ].map { "\(formEncode($0.0))=\(formEncode($0.1))" }.joined(separator: "&")
        return URL(string: "\(scheme)://\(host)?\(query)") ?? URL(string: "\(scheme)://\(host)")!
    }

    /// nil unless the URL is `widgfred://open` with non-empty `definition` and `screen`. Malformed or non-object
    /// `params` open the screen without params.
    public static func parse(_ url: URL) -> OpenTarget? {
        guard url.scheme?.lowercased() == scheme, url.host?.lowercased() == host else { return nil }
        guard let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedQuery else { return nil }
        var values: [String: String] = [:]
        for pair in query.split(separator: "&", omittingEmptySubsequences: true) {
            let parts = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            guard let name = formDecode(String(parts[0])) else { continue }
            let value = parts.count > 1 ? formDecode(String(parts[1])) : ""
            if values[name] == nil, let value { values[name] = value } // first occurrence wins, like get()
        }
        // Any web page or app can fire this link, and both ids become API path segments: accept plain ids only.
        guard let definitionId = values["definition"], isPlainId(definitionId),
              let screen = values["screen"], isPlainId(screen)
        else { return nil }
        var params: [String: ScalarValue] = [:]
        if let raw = values["params"], let decoded = try? JSONDecoder().decode([String: ScalarValue].self, from: Data(raw.utf8)) {
            params = decoded
        }
        return OpenTarget(definitionId: definitionId, screen: screen, params: params)
    }

    /// Letters, digits, `_` and `-`, 1–64 characters (definition ids are `wd_<hex>`, screen ids are identifiers).
    static func isPlainId(_ s: String) -> Bool {
        (1...64).contains(s.count) && s.unicodeScalars.allSatisfy { c in
            ("a"..."z").contains(c) || ("A"..."Z").contains(c) || ("0"..."9").contains(c) || c == "_" || c == "-"
        }
    }

    public static func parse(_ string: String) -> OpenTarget? {
        URL(string: string).flatMap(parse(_:))
    }

    /// JSON text for `params`, as sent in the deep link and in `GET /v1/device/screens/...?params=`.
    public static func paramsJSON(_ params: [String: ScalarValue]) -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        guard let data = try? encoder.encode(params) else { return "{}" }
        return String(decoding: data, as: UTF8.self)
    }

    // MARK: Percent encoding

    private static let formSafe = Set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789*-._".utf8)
    private static let unreserved = Set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~".utf8)

    /// `URLSearchParams` serialization of one component (space → `+`).
    static func formEncode(_ s: String) -> String {
        encode(s, safe: formSafe, spaceAsPlus: true)
    }

    /// Strict RFC 3986 component encoding (space → `%20`), for plain query strings.
    static func percentEncode(_ s: String) -> String {
        encode(s, safe: unreserved, spaceAsPlus: false)
    }

    private static func encode(_ s: String, safe: Set<UInt8>, spaceAsPlus: Bool) -> String {
        var out = ""
        for byte in s.utf8 {
            if safe.contains(byte) {
                out.unicodeScalars.append(Unicode.Scalar(byte))
            } else if byte == 0x20 && spaceAsPlus {
                out += "+"
            } else {
                out += String(format: "%%%02X", byte)
            }
        }
        return out
    }

    /// `+` → space, then percent-decoding as UTF-8. nil on invalid escapes.
    static func formDecode(_ s: String) -> String? {
        s.replacingOccurrences(of: "+", with: " ").removingPercentEncoding
    }
}
