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
    /// Lock Screen families: draw the system's soft backdrop. Absent on older servers and Home Screen snapshots; absent means true.
    public var lockScreenBackground: Bool?
    /// When the widget should ask again if no push arrives (ISO 8601).
    public var nextRefresh: String
    /// The user's local day (`YYYY-MM-DD`, in `timeZone`) this snapshot was resolved for. Absent on older servers.
    public var day: String?
    /// The profile's IANA time zone. Taps take their `day` in this zone, not the phone's.
    public var timeZone: String?
    /// The resolved root after one tap, by the action's `variant` key. Absent on older servers.
    public var variants: [String: SnapshotVariant]?

    public init(
        schemaVersion: Int = 1, definitionId: String, version: Int, family: Family, generatedAt: String,
        hash: String, root: Node, background: WidgetColor? = nil, fullBleed: Bool? = nil, nextRefresh: String,
        day: String? = nil, timeZone: String? = nil, variants: [String: SnapshotVariant]? = nil,
        lockScreenBackground: Bool? = nil
    ) {
        self.lockScreenBackground = lockScreenBackground
        self.schemaVersion = schemaVersion; self.definitionId = definitionId; self.version = version
        self.family = family; self.generatedAt = generatedAt; self.hash = hash; self.root = root
        self.background = background; self.fullBleed = fullBleed; self.nextRefresh = nextRefresh
        self.day = day; self.timeZone = timeZone; self.variants = variants
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        schemaVersion = try c.decode(Int.self, forKey: .schemaVersion)
        definitionId = try c.decode(String.self, forKey: .definitionId)
        version = try c.decode(Int.self, forKey: .version)
        family = try c.decode(Family.self, forKey: .family)
        generatedAt = try c.decode(String.self, forKey: .generatedAt)
        hash = try c.decode(String.self, forKey: .hash)
        root = try c.decode(Node.self, forKey: .root)
        background = try c.decodeIfPresent(WidgetColor.self, forKey: .background)
        fullBleed = try c.decodeIfPresent(Bool.self, forKey: .fullBleed)
        lockScreenBackground = (try? c.decodeIfPresent(Bool.self, forKey: .lockScreenBackground)) ?? nil
        nextRefresh = try c.decode(String.self, forKey: .nextRefresh)
        // The offline-tap fields never fail a snapshot: whatever is malformed is treated as absent.
        day = (try? c.decodeIfPresent(String.self, forKey: .day)) ?? nil
        timeZone = (try? c.decodeIfPresent(String.self, forKey: .timeZone)) ?? nil
        variants = SnapshotVariant.decodeLossy(from: c, forKey: .variants)
    }

    /// False when the server produced a schema newer than this build understands; render a
    /// "update the app" placeholder instead of guessing.
    public var isSupported: Bool { schemaVersion <= maxSupportedSchemaVersion }

    /// Whether the Lock Screen backdrop is on: a missing value means true.
    public var drawsLockScreenBackground: Bool { lockScreenBackground != false }

    /// First `open` in tree order, skipping hidden nodes (the whole-widget tap target of systemSmall and the Lock Screen families).
    public var firstOpen: OpenAction? { root.firstOpen }

    public var generatedAtDate: Date? { ISODate.parse(generatedAt) }
    public var nextRefreshDate: Date? { ISODate.parse(nextRefresh) }
}

/// What a snapshot looks like after one tap (`SnapshotVariants` in types.ts): the resolved root, with no variants of its own.
public struct SnapshotVariant: Equatable, Sendable, Codable {
    public var root: Node

    public init(root: Node) { self.root = root }

    /// Decodes `{ key: { root } }`, dropping the entries that aren't understood. Nil when absent or not an object.
    static func decodeLossy<K: CodingKey>(from c: KeyedDecodingContainer<K>, forKey key: K) -> [String: SnapshotVariant]? {
        guard let lossy = (try? c.decodeIfPresent([String: Lossy<SnapshotVariant>].self, forKey: key)) ?? nil else { return nil }
        return lossy.compactMapValues(\.value)
    }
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
