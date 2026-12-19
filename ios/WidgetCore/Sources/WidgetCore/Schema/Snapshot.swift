import Foundation

/// A fully resolved render tree for one definition, one family and one user (Snapshot in types.ts).
public struct Snapshot: Equatable, Sendable, Codable {
    public var schemaVersion: Int
    public var definitionId: String
    public var version: Int
    public var family: Family
    public var generatedAt: String
    public var hash: String
    public var root: Node
    public var background: WidgetColor?
    public var fullBleed: Bool?
    /// When the widget should ask again if no push arrives (ISO 8601).
    public var nextRefresh: String

    public init(
        schemaVersion: Int = 1, definitionId: String, version: Int, family: Family, generatedAt: String,
        hash: String, root: Node, background: WidgetColor? = nil, fullBleed: Bool? = nil, nextRefresh: String
    ) {
        self.schemaVersion = schemaVersion; self.definitionId = definitionId; self.version = version
        self.family = family; self.generatedAt = generatedAt; self.hash = hash; self.root = root
        self.background = background; self.fullBleed = fullBleed; self.nextRefresh = nextRefresh
    }

    /// False when the server produced a schema newer than this build understands; render a
    /// "update the app" placeholder instead of guessing.
    public var isSupported: Bool { schemaVersion <= maxSupportedSchemaVersion }

    /// First `open` in tree order, skipping hidden nodes (the systemSmall whole-widget tap target).
    public var firstOpen: OpenAction? { root.firstOpen }

    public var generatedAtDate: Date? { ISODate.parse(generatedAt) }
    public var nextRefreshDate: Date? { ISODate.parse(nextRefresh) }
}

/// `app` of a definition (S2): the icon name, color and main screen the builder set. Everything optional.
public struct AppIdentity: Equatable, Sendable, Codable {
    public var icon: String?
    /// Hex `#RRGGBB(AA)` or a semantic color name (a `ColorLiteral`).
    public var color: String?
    public var home: String?

    public init(icon: String? = nil, color: String? = nil, home: String? = nil) {
        self.icon = icon; self.color = color; self.home = home
    }
}

public struct DefinitionSummary: Equatable, Sendable, Codable, Identifiable {
    public var id: String
    public var name: String
    public var description: String?
    public var version: Int
    public var families: [Family]
    /// Absent on older servers and for definitions without `app`.
    public var app: AppIdentity?
    /// The resolved main screen; absent = the app has no main view.
    public var home: String?
    /// ISO 8601 time the current version was published (absent on older servers).
    public var publishedAt: String?

    public init(
        id: String, name: String, description: String? = nil, version: Int, families: [Family],
        app: AppIdentity? = nil, home: String? = nil, publishedAt: String? = nil
    ) {
        self.id = id; self.name = name; self.description = description; self.version = version
        self.families = families; self.app = app; self.home = home; self.publishedAt = publishedAt
    }

    public var publishedAtDate: Date? { publishedAt.flatMap(ISODate.parse) }

    /// Where the app's main view lives (opened by the Open button and the "Open mini app" intent).
    public var homeTarget: OpenTarget? {
        home.map { OpenTarget(definitionId: id, screen: $0) }
    }

    private enum Keys: String, CodingKey { case id, name, description, version, families, app, home, publishedAt }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        description = try c.decodeIfPresent(String.self, forKey: .description)
        version = try c.decode(Int.self, forKey: .version)
        // Drop families this build doesn't know (e.g. accessory families added later).
        families = try c.decode([String].self, forKey: .families).compactMap(Family.init(rawValue:))
        app = try? c.decodeIfPresent(AppIdentity.self, forKey: .app)
        home = try? c.decodeIfPresent(String.self, forKey: .home)
        publishedAt = try? c.decodeIfPresent(String.self, forKey: .publishedAt)
    }
}

public enum ISODate {
    public static func parse(_ s: String) -> Date? {
        let fractional = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
        if let d = try? Date(s, strategy: fractional) { return d }
        return try? Date(s, strategy: Date.ISO8601FormatStyle())
    }
}
