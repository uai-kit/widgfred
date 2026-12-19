import Foundation

public struct CachedSnapshot: Codable, Equatable, Sendable {
    public var snapshot: Snapshot
    public var etag: String?
    /// Last time the server confirmed this snapshot is current (updated on 304 as well).
    public var fetchedAt: Date

    public init(snapshot: Snapshot, etag: String?, fetchedAt: Date) {
        self.snapshot = snapshot; self.etag = etag; self.fetchedAt = fetchedAt
    }
}

public struct CachedDefinitions: Codable, Equatable, Sendable {
    public var definitions: [DefinitionSummary]
    public var fetchedAt: Date
}

/// Snapshot JSON + ETag per (definitionId, family), and the definitions list, as plain files.
/// Lives in the App Group container (shared by app and widget); falls back to the Caches directory when the
/// group isn't available (unsigned simulator builds), in which case app and extension don't share a cache.
public struct SnapshotCache: Sendable {
    public let directory: URL
    public let isAppGroup: Bool

    public init(directory: URL, isAppGroup: Bool = false) {
        self.directory = directory
        self.isAppGroup = isAppGroup
    }

    public static func resolve(appGroup: String) -> SnapshotCache {
        let fm = FileManager.default
        if let container = fm.containerURL(forSecurityApplicationGroupIdentifier: appGroup) {
            return SnapshotCache(directory: container.appendingPathComponent("widgfred", isDirectory: true), isAppGroup: true)
        }
        let caches = fm.urls(for: .cachesDirectory, in: .userDomainMask).first ?? fm.temporaryDirectory
        return SnapshotCache(directory: caches.appendingPathComponent("widgfred", isDirectory: true))
    }

    public static var shared: SnapshotCache { resolve(appGroup: AppConfig.current.appGroup) }

    // MARK: Snapshots

    public func load(definitionId: String, family: Family) -> CachedSnapshot? {
        read(CachedSnapshot.self, at: snapshotURL(definitionId, family))
    }

    public func store(_ snapshot: Snapshot, etag: String?, fetchedAt: Date = Date()) {
        write(
            CachedSnapshot(snapshot: snapshot, etag: etag, fetchedAt: fetchedAt),
            to: snapshotURL(snapshot.definitionId, snapshot.family)
        )
    }

    /// The profile's time zone as the freshest cached snapshot of the definition (any family) reports it. Taps take their
    /// `day` in this zone; nil when nothing is cached or the server didn't send a zone.
    public func timeZone(definitionId: String) -> String? {
        Family.allCases
            .compactMap { load(definitionId: definitionId, family: $0) }
            .filter { $0.snapshot.timeZone != nil }
            .max { $0.fetchedAt < $1.fetchedAt }?
            .snapshot.timeZone
    }

    /// 304: the cached snapshot is still current.
    public func touch(definitionId: String, family: Family, at date: Date = Date()) {
        guard var cached = load(definitionId: definitionId, family: family) else { return }
        cached.fetchedAt = date
        write(cached, to: snapshotURL(definitionId, family))
    }

    // MARK: Definitions

    public func loadDefinitions() -> CachedDefinitions? {
        read(CachedDefinitions.self, at: directory.appendingPathComponent("definitions.json"))
    }

    public func storeDefinitions(_ definitions: [DefinitionSummary], fetchedAt: Date = Date()) {
        write(CachedDefinitions(definitions: definitions, fetchedAt: fetchedAt), to: directory.appendingPathComponent("definitions.json"))
    }

    // MARK: Housekeeping

    public func sizeInBytes() -> Int {
        guard let files = try? FileManager.default.contentsOfDirectory(
            at: directory, includingPropertiesForKeys: [.fileSizeKey]
        ) else { return 0 }
        return files.reduce(0) { $0 + ((try? $1.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0) }
    }

    public func entryCount() -> Int {
        (try? FileManager.default.contentsOfDirectory(atPath: directory.path).count) ?? 0
    }

    /// Removes everything (used on revoke / unpair / "Clear cache").
    public func wipe() {
        try? FileManager.default.removeItem(at: directory)
    }

    // MARK: Files

    private func snapshotURL(_ definitionId: String, _ family: Family) -> URL {
        let safe = String(definitionId.map { $0.isLetter || $0.isNumber || $0 == "_" || $0 == "-" ? $0 : "-" })
        return directory.appendingPathComponent("snapshot_\(safe)_\(family.rawValue).json")
    }

    private func read<T: Decodable>(_ type: T.Type, at url: URL) -> T? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? Self.decoder.decode(type, from: data)
    }

    private func write<T: Encodable>(_ value: T, to url: URL) {
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try Self.encoder.encode(value).write(to: url, options: .atomic)
        } catch {
            // Cache failures are non-fatal: the widget just refetches next time.
        }
    }

    private static var encoder: JSONEncoder {
        let e = JSONEncoder()
        e.dateEncodingStrategy = .iso8601
        return e
    }

    private static var decoder: JSONDecoder {
        let d = JSONDecoder()
        d.dateDecodingStrategy = .iso8601
        return d
    }
}
