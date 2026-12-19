import Foundation

// `GET /v1/device/apps/:id` and `GET /v1/device/apps/:id/activity` (the app page: data, permissions, activity).
// Unknown permission kinds / event types are skipped so a newer server can't break the page.

/// What an app may do (S7). Unknown kinds are dropped while decoding.
public enum AppPermission: Equatable, Sendable {
    /// A host, a pattern with `*` ("*.dyn.example.com"), or exactly "*" (unknown: chosen by its data).
    case network(host: String)
    /// A named service the app gets its data from.
    case service(name: String)
    case secret(name: String)
    case checkins
    /// The app keeps values the user logs (counters, choices, dates).
    case values
    case push
}

/// One built-in list's stored data (S7). `id` is the source id.
public struct AppDataList: Equatable, Sendable {
    public var id: String
    public var items: Int
    public var checkins: Int
    /// The oldest check-in day, `YYYY-MM-DD`.
    public var since: String?

    public init(id: String, items: Int, checkins: Int, since: String? = nil) {
        self.id = id; self.items = items; self.checkins = checkins; self.since = since
    }
}

/// One built-in value store's stored data. `id` is the source id.
public struct AppDataStore: Equatable, Sendable {
    public var id: String
    public var items: Int
    public var entries: Int
    /// The oldest entry day, `YYYY-MM-DD`.
    public var since: String?

    public init(id: String, items: Int, entries: Int, since: String? = nil) {
        self.id = id; self.items = items; self.entries = entries; self.since = since
    }
}

public struct AppData: Equatable, Sendable {
    public var lists: [AppDataList]
    public var stores: [AppDataStore]
    public init(lists: [AppDataList] = [], stores: [AppDataStore] = []) { self.lists = lists; self.stores = stores }
}

public struct AppInfo: Equatable, Sendable, Decodable {
    public var id: String
    public var name: String
    public var description: String?
    public var app: AppIdentity?
    public var version: Int
    public var publishedAt: String?
    public var families: [Family]
    public var screens: [String]
    public var home: String?
    public var permissions: [AppPermission]
    public var data: AppData

    public init(
        id: String, name: String, description: String? = nil, app: AppIdentity? = nil, version: Int,
        publishedAt: String? = nil, families: [Family] = [], screens: [String] = [], home: String? = nil,
        permissions: [AppPermission] = [], data: AppData = AppData()
    ) {
        self.id = id; self.name = name; self.description = description; self.app = app; self.version = version
        self.publishedAt = publishedAt; self.families = families; self.screens = screens; self.home = home
        self.permissions = permissions; self.data = data
    }

    private enum Keys: String, CodingKey {
        case id, name, description, app, version, publishedAt, families, screens, home, permissions, data
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        description = try c.decodeIfPresent(String.self, forKey: .description)
        app = try? c.decodeIfPresent(AppIdentity.self, forKey: .app)
        version = try c.decode(Int.self, forKey: .version)
        publishedAt = try? c.decodeIfPresent(String.self, forKey: .publishedAt)
        families = ((try? c.decode([String].self, forKey: .families)) ?? []).compactMap(Family.init(rawValue:))
        screens = (try? c.decode([String].self, forKey: .screens)) ?? []
        home = try? c.decodeIfPresent(String.self, forKey: .home)
        permissions = ((try? c.decode([Lossy<AppPermission>].self, forKey: .permissions)) ?? []).compactMap(\.value)
        data = (try? c.decode(AppData.self, forKey: .data)) ?? AppData()
    }
}

/// Decodes one array element, or nil when it isn't understood (the array keeps the rest).
struct Lossy<T: Decodable>: Decodable {
    let value: T?
    init(from decoder: Decoder) throws { value = try? T(from: decoder) }
}

extension AppPermission: Decodable {
    private enum Keys: String, CodingKey { case kind, host, name }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        switch try c.decode(String.self, forKey: .kind) {
        case "network": self = .network(host: try c.decode(String.self, forKey: .host))
        case "secret": self = .secret(name: try c.decode(String.self, forKey: .name))
        case "service": self = .service(name: try c.decode(String.self, forKey: .name))
        case "checkins": self = .checkins
        case "values": self = .values
        case "push": self = .push
        default:
            throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "unknown permission kind")
        }
    }
}

extension AppDataList: Decodable {
    private enum Keys: String, CodingKey { case id, items, checkins, since }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        id = try c.decode(String.self, forKey: .id)
        items = try c.decode(Int.self, forKey: .items)
        checkins = try c.decode(Int.self, forKey: .checkins)
        since = try? c.decodeIfPresent(String.self, forKey: .since)
    }
}

extension AppDataStore: Decodable {
    private enum Keys: String, CodingKey { case id, items, entries, since }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        id = try c.decode(String.self, forKey: .id)
        items = try c.decode(Int.self, forKey: .items)
        entries = try c.decode(Int.self, forKey: .entries)
        since = try? c.decodeIfPresent(String.self, forKey: .since)
    }
}

extension AppData: Decodable {
    private enum Keys: String, CodingKey { case lists, stores }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        lists = ((try? c.decode([Lossy<AppDataList>].self, forKey: .lists)) ?? []).compactMap(\.value)
        stores = ((try? c.decode([Lossy<AppDataStore>].self, forKey: .stores)) ?? []).compactMap(\.value)
    }
}

// MARK: Activity

/// One line of the app's activity (S6). Types the device doesn't know are skipped while decoding.
public struct ActivityEvent: Equatable, Sendable {
    public enum Kind: Equatable, Sendable {
        case definitionPublished(version: Int?)
        case snapshotResolved(version: Int?)
        case snapshotFetched
        case screenOpened(screen: String)
        case checkSet(list: String?, item: String, itemName: String?, done: Bool, day: String?)
        /// `value` is nil when cleared; `day` is "" for date items. `today`: whether `day` is the user's today (in the
        /// profile's time zone) when the list was read; nil from older servers and for date items.
        case valueSet(
            store: String, item: String, itemName: String?, kind: ChangeKind?, value: ChangeValue?,
            optionLabel: String?, day: String?, today: Bool? = nil
        )
    }

    public var at: String
    public var kind: Kind
    public var family: Family?
    /// Whether the event came from this device.
    public var thisDevice: Bool
    /// The value or check change was an undo (`detail.undo: true`).
    public var undone: Bool

    public init(at: String, kind: Kind, family: Family? = nil, thisDevice: Bool, undone: Bool = false) {
        self.at = at; self.kind = kind; self.family = family; self.thisDevice = thisDevice; self.undone = undone
    }

    public var date: Date? { ISODate.parse(at) }
}

/// The activity array, with unknown or malformed events dropped.
public struct ActivityList: Equatable, Sendable, Decodable {
    public var events: [ActivityEvent]

    public init(events: [ActivityEvent]) { self.events = events }

    public init(from decoder: Decoder) throws {
        var container = try decoder.unkeyedContainer()
        var events: [ActivityEvent] = []
        while !container.isAtEnd {
            let lossy = try container.decode(Lossy<RawActivity>.self)
            if let event = lossy.value.flatMap(ActivityEvent.init(raw:)) { events.append(event) }
        }
        self.events = events
    }
}

struct RawActivity: Decodable {
    var at: String?
    var type: String?
    var family: String?
    var detail: Detail?
    var thisDevice: Bool?

    struct Detail: Decodable {
        var version: Int?
        var screen: String?
        var list: String?
        var item: String?
        var done: Bool?
        var day: String?
        var itemName: String?
        var store: String?
        var kind: ChangeKind?
        var value: ChangeValue?
        var optionLabel: String?
        var today: Bool?
        var undo: Bool?

        private enum Keys: String, CodingKey {
            case version, screen, list, item, done, day, itemName, store, kind, value, optionLabel, today, undo
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            version = try? c.decodeIfPresent(Int.self, forKey: .version)
            screen = try? c.decodeIfPresent(String.self, forKey: .screen)
            list = try? c.decodeIfPresent(String.self, forKey: .list)
            item = try? c.decodeIfPresent(String.self, forKey: .item)
            done = try? c.decodeIfPresent(Bool.self, forKey: .done)
            day = try? c.decodeIfPresent(String.self, forKey: .day)
            itemName = try? c.decodeIfPresent(String.self, forKey: .itemName)
            store = try? c.decodeIfPresent(String.self, forKey: .store)
            kind = try? c.decodeIfPresent(ChangeKind.self, forKey: .kind)
            value = (try? c.decodeIfPresent(ChangeValue.self, forKey: .value)) ?? nil
            optionLabel = try? c.decodeIfPresent(String.self, forKey: .optionLabel)
            today = try? c.decodeIfPresent(Bool.self, forKey: .today)
            undo = try? c.decodeIfPresent(Bool.self, forKey: .undo)
        }
    }

    private enum Keys: String, CodingKey { case at, type, family, detail, thisDevice }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        at = try? c.decodeIfPresent(String.self, forKey: .at)
        type = try? c.decodeIfPresent(String.self, forKey: .type)
        family = try? c.decodeIfPresent(String.self, forKey: .family)
        detail = try? c.decodeIfPresent(Detail.self, forKey: .detail)
        thisDevice = try? c.decodeIfPresent(Bool.self, forKey: .thisDevice)
    }
}

extension ActivityEvent {
    init?(raw: RawActivity) {
        guard let at = raw.at, let type = raw.type else { return nil }
        let d = raw.detail
        let kind: Kind
        switch type {
        case "definition.published": kind = .definitionPublished(version: d?.version)
        case "snapshot.resolved": kind = .snapshotResolved(version: d?.version)
        case "snapshot.fetched": kind = .snapshotFetched
        case "screen.opened":
            guard let screen = d?.screen else { return nil }
            kind = .screenOpened(screen: screen)
        case "check.set":
            guard let item = d?.item, let done = d?.done else { return nil }
            kind = .checkSet(list: d?.list, item: item, itemName: d?.itemName, done: done, day: d?.day)
        case "value.set":
            guard let store = d?.store, let item = d?.item else { return nil }
            kind = .valueSet(
                store: store, item: item, itemName: d?.itemName, kind: d?.kind, value: d?.value,
                optionLabel: d?.optionLabel, day: d?.day, today: d?.today
            )
        default:
            return nil
        }
        self.init(
            at: at, kind: kind, family: raw.family.flatMap(Family.init(rawValue:)), thisDevice: raw.thisDevice ?? false,
            undone: d?.undo == true
        )
    }
}
