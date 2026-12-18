import XCTest
@testable import WidgetCore

final class StorageTests: XCTestCase {
    private func tempCache() -> SnapshotCache {
        SnapshotCache(directory: FileManager.default.temporaryDirectory.appendingPathComponent("widgfred-test-\(UUID().uuidString)"))
    }

    private func fixture(_ name: String) throws -> Snapshot {
        try JSONDecoder().decode(Snapshot.self, from: Data(contentsOf: Repo.fixturesDir.appendingPathComponent(name)))
    }

    func testCacheStoreLoadTouchWipe() throws {
        let cache = tempCache()
        defer { cache.wipe() }
        let snap = try fixture("bookings-small.json")
        XCTAssertNil(cache.load(definitionId: snap.definitionId, family: .systemSmall))

        let t0 = Date(timeIntervalSince1970: 1_000)
        cache.store(snap, etag: "\"e1\"", fetchedAt: t0)
        let loaded = try XCTUnwrap(cache.load(definitionId: snap.definitionId, family: .systemSmall))
        XCTAssertEqual(loaded.snapshot, snap)
        XCTAssertEqual(loaded.etag, "\"e1\"")
        XCTAssertEqual(loaded.fetchedAt.timeIntervalSince1970, 1_000, accuracy: 1)
        XCTAssertNil(cache.load(definitionId: snap.definitionId, family: .systemMedium))

        cache.touch(definitionId: snap.definitionId, family: .systemSmall, at: Date(timeIntervalSince1970: 5_000))
        XCTAssertEqual(cache.load(definitionId: snap.definitionId, family: .systemSmall)?.fetchedAt.timeIntervalSince1970 ?? 0, 5_000, accuracy: 1)
        XCTAssertEqual(cache.load(definitionId: snap.definitionId, family: .systemSmall)?.etag, "\"e1\"")

        cache.storeDefinitions([DefinitionSummary(id: "wd_1", name: "A", version: 1, families: [.systemSmall])])
        XCTAssertEqual(cache.loadDefinitions()?.definitions.first?.name, "A")
        XCTAssertGreaterThan(cache.sizeInBytes(), 0)
        XCTAssertEqual(cache.entryCount(), 2)

        cache.wipe()
        XCTAssertNil(cache.load(definitionId: snap.definitionId, family: .systemSmall))
        XCTAssertNil(cache.loadDefinitions())
        XCTAssertEqual(cache.sizeInBytes(), 0)
    }

    func testCredentialStoreRoundTrip() throws {
        let store = CredentialStore(storage: InMemorySecretStorage())
        XCTAssertNil(store.load())
        let creds = Credentials(apiBaseURL: "http://localhost:8787", deviceId: "dev_1", token: "t")
        try store.save(creds)
        XCTAssertEqual(store.load(), creds)
        store.delete()
        XCTAssertNil(store.load())
    }

    func testAppConfigDefaultsAndExpansion() {
        let d = AppConfig(info: nil)
        XCTAssertEqual(d.appGroup, "group.com.example.widgfred")
        XCTAssertNil(d.keychainGroup)
        XCTAssertEqual(d.apnsEnvironment, .sandbox)
        let c = AppConfig(info: [
            "WidgfredAppGroup": "group.x.y", "WidgfredKeychainGroup": "TEAM.x.y.shared", "WidgfredAPNsEnvironment": "production",
        ])
        XCTAssertEqual(c.appGroup, "group.x.y")
        XCTAssertEqual(c.keychainGroup, "TEAM.x.y.shared")
        XCTAssertEqual(c.apnsEnvironment, .production)
        // Unexpanded build settings are ignored.
        XCTAssertNil(AppConfig(info: ["WidgfredKeychainGroup": "$(AppIdentifierPrefix)x"]).keychainGroup)
    }

    func testHexToken() {
        XCTAssertEqual(PushTokenUploader.hex(Data([0x00, 0xAB, 0xFF])), "00abff")
    }
}
