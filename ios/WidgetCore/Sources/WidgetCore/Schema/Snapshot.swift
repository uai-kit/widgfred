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

public struct DefinitionSummary: Equatable, Sendable, Codable, Identifiable {
    public var id: String
    public var name: String
    public var description: String?
    public var version: Int
    public var families: [Family]

    public init(id: String, name: String, description: String? = nil, version: Int, families: [Family]) {
        self.id = id; self.name = name; self.description = description; self.version = version
        self.families = families
    }

    private enum Keys: String, CodingKey { case id, name, description, version, families }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        description = try c.decodeIfPresent(String.self, forKey: .description)
        version = try c.decode(Int.self, forKey: .version)
        // Drop families this build doesn't know (e.g. accessory families added later).
        families = try c.decode([String].self, forKey: .families).compactMap(Family.init(rawValue:))
    }
}

public enum ISODate {
    public static func parse(_ s: String) -> Date? {
        let fractional = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
        if let d = try? Date(s, strategy: fractional) { return d }
        return try? Date(s, strategy: Date.ISO8601FormatStyle())
    }
}
