import SwiftUI
import XCTest
import ImageIO
@testable import WidgetCore

/// S3–S5, S8: the Apps hub (decoding, icon, plain words, preferences, directory, icon PNG).
final class AppHubTests: XCTestCase {
    private func client() -> APIClient {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        return APIClient(baseURL: URL(string: "http://localhost:8787")!, token: "tok", session: URLSession(configuration: config))
    }

    private func utc() -> Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }

    // MARK: Decoding

    func testDefinitionSummaryDecodesAppHomeAndPublishedAt() throws {
        let json = """
        [{"id":"wd_1","name":"Habits","version":3,"families":["systemSmall"],
          "app":{"icon":"flame","color":"#FF8800","home":"habits"},"home":"habits","publishedAt":"2026-03-02T10:00:00.000Z"}]
        """
        let list = try JSONDecoder().decode([DefinitionSummary].self, from: Data(json.utf8))
        XCTAssertEqual(list[0].app, AppIdentity(icon: "flame", color: "#FF8800", home: "habits"))
        XCTAssertEqual(list[0].home, "habits")
        XCTAssertEqual(list[0].publishedAt, "2026-03-02T10:00:00.000Z")
        XCTAssertNotNil(list[0].publishedAtDate)
        XCTAssertEqual(list[0].homeTarget, OpenTarget(definitionId: "wd_1", screen: "habits"))
    }

    func testDefinitionSummaryOlderServerHasNoNewFields() throws {
        let json = #"[{"id":"wd_1","name":"A","version":1,"families":[]}]"#
        let list = try JSONDecoder().decode([DefinitionSummary].self, from: Data(json.utf8))
        XCTAssertNil(list[0].app)
        XCTAssertNil(list[0].home)
        XCTAssertNil(list[0].publishedAt)
        XCTAssertNil(list[0].homeTarget)
    }

    func testDefinitionSummaryCacheRoundTrip() throws {
        let d = DefinitionSummary(
            id: "wd_1", name: "A", version: 1, families: [.systemSmall],
            app: AppIdentity(icon: nil, color: "green", home: "x"), home: "x", publishedAt: "2026-03-02T10:00:00Z"
        )
        let back = try JSONDecoder().decode(DefinitionSummary.self, from: JSONEncoder().encode(d))
        XCTAssertEqual(back, d)
    }

    func testAppInfoDecodesAndSkipsUnknownPermissions() throws {
        let json = """
        {"id":"wd_1","name":"Habits","description":"Track","app":{"icon":"flame"},"version":4,
         "publishedAt":"2026-03-02T10:00:00Z","families":["systemSmall","accessoryX"],"screens":["habits","detail"],"home":"habits",
         "permissions":[{"kind":"network","host":"api.example.com"},{"kind":"secret","name":"KEY"},{"kind":"checkins"},
                        {"kind":"push"},{"kind":"teleport"},{"kind":"network"}],
         "data":{"lists":[{"id":"habits","items":6,"checkins":143,"since":"2026-03-02"},{"id":"empty","items":0,"checkins":0}]}}
        """
        let info = try JSONDecoder().decode(AppInfo.self, from: Data(json.utf8))
        XCTAssertEqual(info.id, "wd_1")
        XCTAssertEqual(info.version, 4)
        XCTAssertEqual(info.families, [.systemSmall])
        XCTAssertEqual(info.screens, ["habits", "detail"])
        XCTAssertEqual(info.home, "habits")
        XCTAssertEqual(info.permissions, [.network(host: "api.example.com"), .secret(name: "KEY"), .checkins, .push])
        XCTAssertEqual(info.data.lists, [
            AppDataList(id: "habits", items: 6, checkins: 143, since: "2026-03-02"),
            AppDataList(id: "empty", items: 0, checkins: 0, since: nil),
        ])
    }

    func testAppInfoMinimal() throws {
        let json = #"{"id":"wd_1","name":"A","version":1,"families":[],"screens":[],"permissions":[],"data":{"lists":[]}}"#
        let info = try JSONDecoder().decode(AppInfo.self, from: Data(json.utf8))
        XCTAssertNil(info.home)
        XCTAssertNil(info.description)
        XCTAssertNil(info.publishedAt)
    }

    func testActivityDecodesLenientlyAndSkipsUnknown() throws {
        let json = """
        [{"at":"2026-03-02T10:00:00Z","type":"definition.published","detail":{"version":4},"thisDevice":false},
         {"at":"2026-03-02T09:00:00Z","type":"snapshot.resolved","family":"systemMedium","detail":{"version":4},"thisDevice":true},
         {"at":"2026-03-02T08:00:00Z","type":"snapshot.fetched","family":"systemSmall","detail":{},"thisDevice":true},
         {"at":"2026-03-02T07:00:00Z","type":"screen.opened","detail":{"screen":"habits"},"thisDevice":true},
         {"at":"2026-03-02T06:00:00Z","type":"check.set","detail":{"list":"habits","item":"water","done":true,"day":"2026-03-02","itemName":"Water"},"thisDevice":true},
         {"at":"2026-03-02T05:00:00Z","type":"push.sent","thisDevice":false},
         {"at":"2026-03-02T04:00:00Z","type":"screen.opened","detail":{},"thisDevice":true},
         {"at":"2026-03-02T03:00:00Z","type":"check.set","detail":{"item":"x","done":"yes"}},
         {"nonsense":true}]
        """
        let events = try JSONDecoder().decode(ActivityList.self, from: Data(json.utf8)).events
        XCTAssertEqual(events.map(\.kind), [
            .definitionPublished(version: 4),
            .snapshotResolved(version: 4),
            .snapshotFetched,
            .screenOpened(screen: "habits"),
            .checkSet(list: "habits", item: "water", itemName: "Water", done: true, day: "2026-03-02"),
        ])
        XCTAssertEqual(events[1].family, .systemMedium)
        XCTAssertFalse(events[0].thisDevice)
        XCTAssertTrue(events[1].thisDevice)
    }

    // MARK: API client

    func testAppInfoRequest() async throws {
        let body = #"{"id":"wd_1","name":"A","version":1,"families":[],"screens":[],"permissions":[],"data":{"lists":[]}}"#
        StubURLProtocol.install { _ in (200, [:], Data(body.utf8)) }
        let info = try await client().appInfo(definitionId: "wd_1")
        XCTAssertEqual(info.id, "wd_1")
        let req = try XCTUnwrap(StubURLProtocol.seen.last)
        XCTAssertEqual(req.httpMethod, "GET")
        XCTAssertEqual(req.url?.absoluteString, "http://localhost:8787/v1/device/apps/wd_1")
        XCTAssertEqual(req.value(forHTTPHeaderField: "Authorization"), "Bearer tok")
    }

    func testAppInfo404IsNotFound() async {
        StubURLProtocol.install { _ in (404, [:], Data(#"{"error":"not_found"}"#.utf8)) }
        do {
            _ = try await client().appInfo(definitionId: "wd_gone")
            XCTFail("expected notFound")
        } catch APIError.notFound {
        } catch {
            XCTFail("\(error)")
        }
    }

    func testActivityRequestAndLimitClamp() async throws {
        StubURLProtocol.install { _ in (200, [:], Data(#"[{"at":"2026-03-02T10:00:00Z","type":"snapshot.fetched","thisDevice":true},{"type":"zzz"}]"#.utf8)) }
        let events = try await client().activity(definitionId: "wd_1", limit: 20)
        XCTAssertEqual(events.count, 1)
        XCTAssertEqual(StubURLProtocol.seen.last?.url?.absoluteString, "http://localhost:8787/v1/device/apps/wd_1/activity?limit=20")

        _ = try await client().activity(definitionId: "wd_1", limit: 999)
        XCTAssertEqual(StubURLProtocol.seen.last?.url?.query, "limit=200")
        _ = try await client().activity(definitionId: "wd_1", limit: 0)
        XCTAssertEqual(StubURLProtocol.seen.last?.url?.query, "limit=1")
    }

    // MARK: Icon

    func testIconUsesSymbolAndColor() {
        let icon = AppIcon(id: "wd_1", name: "Habits", app: AppIdentity(icon: "flame", color: "#102030", home: nil))
        XCTAssertEqual(icon.glyph, .symbol("flame.fill"))
        XCTAssertEqual(icon.background, RGBA(r: 0x10, g: 0x20, b: 0x30))
        XCTAssertEqual(icon.foreground, RGBA(r: 255, g: 255, b: 255))
    }

    func testIconSemanticColor() {
        let icon = AppIcon(id: "wd_1", name: "Habits", app: AppIdentity(icon: "flame", color: "green", home: nil))
        XCTAssertEqual(icon.background, SemanticColor.green.iconRGBA)
        let accent = AppIcon(id: "wd_1", name: "Habits", app: AppIdentity(icon: "flame", color: "accent", home: nil))
        XCTAssertEqual(accent.background, SemanticColor.accent.iconRGBA)
    }

    func testIconLetterFallbackAndDerivedColor() {
        let a = AppIcon(id: "wd_abc", name: "  habit tracker", app: nil)
        XCTAssertEqual(a.glyph, .letter("H"))
        XCTAssertEqual(a, AppIcon(id: "wd_abc", name: "  habit tracker", app: nil), "deterministic")
        // Unknown symbol name or color → letter / derived color.
        let b = AppIcon(id: "wd_abc", name: "Weather", app: AppIdentity(icon: "nope", color: "not-a-color", home: nil))
        XCTAssertEqual(b.glyph, .letter("W"))
        XCTAssertEqual(b.background, a.background, "derived from the id only")
        XCTAssertEqual(AppIcon(id: "wd_x", name: "", app: nil).glyph, .letter("W"))
        XCTAssertEqual(AppIcon(id: "wd_x", name: "😀 Fun", app: nil).glyph, .letter("F"))
        // Different ids spread over the palette.
        let colors = Set((0..<40).map { AppIcon(id: "wd_\($0)", name: "A", app: nil).background.hexString })
        XCTAssertGreaterThan(colors.count, 3)
    }

    func testIconDerivedColorIsStableAcrossRuns() {
        // FNV-1a over the id, not Swift's per-process randomized hashValue: pin one value.
        XCTAssertEqual(AppIcon.paletteIndex(for: "wd_abc"), AppIcon.paletteIndex(for: "wd_abc"))
        XCTAssertEqual(AppIcon.fnv1a("a"), 0xE40C292C)
    }

    func testIconForegroundContrast() {
        func fg(_ hex: String) -> RGBA { AppIcon(id: "x", name: "A", app: AppIdentity(icon: nil, color: hex, home: nil)).foreground }
        let white = RGBA(r: 255, g: 255, b: 255), black = RGBA(r: 0, g: 0, b: 0)
        XCTAssertEqual(fg("#000000"), white)
        XCTAssertEqual(fg("#0A84FF"), white)
        XCTAssertEqual(fg("#FFFFFF"), black)
        XCTAssertEqual(fg("#FFD60A"), black)
        XCTAssertEqual(fg("yellow"), black)
        XCTAssertEqual(fg("blue"), white)
    }

    func testIconPrimarySecondaryTertiaryUseTheBuildersLightValues() {
        func bg(_ color: String) -> RGBA { AppIcon(id: "wd_1", name: "A", app: AppIdentity(icon: nil, color: color, home: nil)).background }
        XCTAssertEqual(bg("primary"), RGBA(r: 0x00, g: 0x00, b: 0x00))
        XCTAssertEqual(bg("secondary"), RGBA(r: 0x8A, g: 0x8A, b: 0x8E))
        XCTAssertEqual(bg("tertiary"), RGBA(r: 0xC4, g: 0xC4, b: 0xC7))
        XCTAssertEqual(bg("clear"), AppIcon.derivedColor(for: "wd_1"), "clear keeps the derived fallback")
    }

    func testIconFromDefinition() {
        let d = DefinitionSummary(id: "wd_1", name: "Habits", version: 1, families: [], app: AppIdentity(icon: "drop", color: "blue", home: nil))
        XCTAssertEqual(AppIcon(definition: d).glyph, .symbol("drop.fill"))
    }

    // MARK: Plain words

    func testActivityWording() {
        func text(_ kind: ActivityEvent.Kind, family: Family? = nil) -> String {
            ActivityEvent(at: "2026-03-02T10:00:00Z", kind: kind, family: family, thisDevice: true).text
        }
        XCTAssertEqual(text(.definitionPublished(version: 4)), "Updated to version 4")
        XCTAssertEqual(text(.snapshotResolved(version: 4), family: .systemSmall), "Widget updated (small)")
        XCTAssertEqual(text(.snapshotResolved(version: 4), family: .systemMedium), "Widget updated (medium)")
        XCTAssertEqual(text(.snapshotFetched, family: .systemLarge), "Widget refreshed (large)")
        XCTAssertEqual(text(.screenOpened(screen: "habits")), "Opened Habits")
        XCTAssertEqual(text(.screenOpened(screen: "storyDetail")), "Opened Story detail")
        XCTAssertEqual(text(.checkSet(list: "h", item: "water_8", itemName: "Water", done: true, day: nil)), "Checked off Water")
        XCTAssertEqual(text(.checkSet(list: "h", item: "water_8", itemName: nil, done: true, day: nil)), "Checked off water_8")
        XCTAssertEqual(text(.checkSet(list: "h", item: "water_8", itemName: "Water", done: false, day: nil)), "Unchecked Water")
    }

    func testConsecutiveRefreshesOfOneFamilyCollapse() {
        func fetched(_ family: Family, _ n: Int) -> ActivityEvent {
            ActivityEvent(at: "2026-03-02T10:0\(n):00Z", kind: .snapshotFetched, family: family, thisDevice: true)
        }
        let opened = ActivityEvent(at: "2026-03-02T09:00:00Z", kind: .screenOpened(screen: "habits"), family: nil, thisDevice: true)
        let events = [fetched(.systemSmall, 5), fetched(.systemSmall, 4), fetched(.systemSmall, 3), fetched(.systemMedium, 2), opened, fetched(.systemSmall, 1)]
        let lines = ActivityLine.lines(from: events)
        XCTAssertEqual(lines.map(\.text), [
            "Widget refreshed (small) · 3 times",
            "Widget refreshed (medium)",
            "Opened Habits",
            "Widget refreshed (small)",
        ])
        XCTAssertEqual(lines[0].count, 3)
        XCTAssertEqual(lines[0].at, "2026-03-02T10:05:00Z", "keeps the newest time")
        XCTAssertEqual(Set(lines.map(\.id)).count, lines.count)
    }

    func testHumanizedIds() {
        XCTAssertEqual("habits".humanized, "Habits")
        XCTAssertEqual("morning_run".humanized, "Morning run")
        XCTAssertEqual("storyDetail".humanized, "Story detail")
        XCTAssertEqual("daily-habit_list".humanized, "Daily habit list")
        XCTAssertEqual("__a--b__".humanized, "A b")
        XCTAssertEqual("".humanized, "")
        XCTAssertEqual("Habits".humanized, "Habits")
    }

    func testServiceAndPatternPermissions() throws {
        let json = """
        {"id":"wd_1","name":"A","version":1,"families":[],"screens":[],
         "permissions":[{"kind":"service","name":"Strava"},{"kind":"network","host":"*.dyn.example.com"},
                        {"kind":"network","host":"*"},{"kind":"service"}],"data":{"lists":[]}}
        """
        let info = try JSONDecoder().decode(AppInfo.self, from: Data(json.utf8))
        XCTAssertEqual(info.permissions, [.service(name: "Strava"), .network(host: "*.dyn.example.com"), .network(host: "*")])
        XCTAssertEqual(info.permissions.map(\.text), [
            "Gets data from Strava", "Connects to *.dyn.example.com", "Connects to sites chosen by its data",
        ])
    }

    func testPermissionWording() {
        XCTAssertEqual(AppPermission.network(host: "api.example.com").text, "Connects to api.example.com")
        XCTAssertEqual(AppPermission.network(host: "*").text, "Connects to sites chosen by its data")
        XCTAssertEqual(AppPermission.service(name: "Strava").text, "Gets data from Strava")
        XCTAssertEqual(AppPermission.secret(name: "OPENWEATHER_KEY").text, "Uses your saved key OPENWEATHER_KEY")
        XCTAssertEqual(AppPermission.checkins.text, "Saves your check-ins")
        XCTAssertEqual(AppPermission.push.text, "Gets updates in the background")
    }

    func testDataWording() {
        let now = ISODate.parse("2026-06-01T00:00:00Z")!
        XCTAssertEqual(AppDataList(id: "habits", items: 6, checkins: 143, since: "2026-03-02").text(now: now, calendar: utc()), "Habits: 6 items, 143 check-ins since Mar 2")
        XCTAssertEqual(AppDataList(id: "habits", items: 1, checkins: 1, since: "2026-03-02").text(now: now, calendar: utc()), "Habits: 1 item, 1 check-in since Mar 2")
        XCTAssertEqual(AppDataList(id: "habits", items: 2, checkins: 0, since: nil).text(now: now, calendar: utc()), "Habits: 2 items, 0 check-ins")
        XCTAssertEqual(AppDataList(id: "habits", items: 2, checkins: 3, since: "2025-12-31").text(now: now, calendar: utc()), "Habits: 2 items, 3 check-ins since Dec 31, 2025")
    }

    func testRelativeUpdatedText() {
        let now = ISODate.parse("2026-06-10T12:00:00Z")!
        func updated(_ iso: String?) -> String? { RelativeTime.updated(iso, now: now, calendar: utc()) }
        XCTAssertEqual(updated("2026-06-10T11:59:40Z"), "Updated just now")
        XCTAssertEqual(updated("2026-06-10T12:05:00Z"), "Updated just now", "clock skew")
        XCTAssertEqual(updated("2026-06-10T11:59:00Z"), "Updated 1 minute ago")
        XCTAssertEqual(updated("2026-06-10T11:15:00Z"), "Updated 45 minutes ago")
        XCTAssertEqual(updated("2026-06-10T11:00:00.000Z"), "Updated 1 hour ago")
        XCTAssertEqual(updated("2026-06-10T07:00:00Z"), "Updated 5 hours ago")
        XCTAssertEqual(updated("2026-06-09T11:00:00Z"), "Updated yesterday")
        XCTAssertEqual(updated("2026-06-06T11:00:00Z"), "Updated 4 days ago")
        XCTAssertEqual(updated("2026-03-02T10:00:00Z"), "Updated Mar 2")
        XCTAssertEqual(updated("2025-03-02T10:00:00Z"), "Updated Mar 2, 2025")
        XCTAssertNil(updated(nil))
        XCTAssertNil(updated("garbage"))
    }

    func testAboutDateText() {
        let now = ISODate.parse("2026-06-10T12:00:00Z")!
        XCTAssertEqual(RelativeTime.updatedOn("2026-03-02T10:00:00Z", now: now, calendar: utc()), "Updated Mar 2, 2026")
        XCTAssertNil(RelativeTime.updatedOn(nil, now: now, calendar: utc()))
    }

    // MARK: Preferences

    private func prefs() -> AppPreferences {
        AppPreferences(suiteName: "widgfred-test-\(UUID().uuidString)")
    }

    func testPreferencesDefaultOnAndPerDefinition() {
        let p = prefs()
        defer { p.wipe() }
        XCTAssertTrue(p.isEnabled("wd_1"))
        p.setEnabled(false, for: "wd_1")
        XCTAssertFalse(p.isEnabled("wd_1"))
        XCTAssertTrue(p.isEnabled("wd_2"))
        XCTAssertEqual(p.disabledIds, ["wd_1"])
        p.setEnabled(true, for: "wd_1")
        XCTAssertTrue(p.isEnabled("wd_1"))
        XCTAssertEqual(p.disabledIds, [])
    }

    func testPreferencesArePersistedInTheSuite() {
        let name = "widgfred-test-\(UUID().uuidString)"
        let a = AppPreferences(suiteName: name)
        defer { a.wipe() }
        a.setEnabled(false, for: "wd_1")
        XCTAssertFalse(AppPreferences(suiteName: name).isEnabled("wd_1"))
    }

    func testPreferencesWipedOnUnpair() {
        let p = prefs()
        let cache = SnapshotCache(directory: FileManager.default.temporaryDirectory.appendingPathComponent("widgfred-test-\(UUID().uuidString)"))
        let creds = CredentialStore(storage: InMemorySecretStorage())
        p.setEnabled(false, for: "wd_1")
        Session.wipeLocalData(credentials: creds, cache: cache, state: SharedState(suiteName: "widgfred-test-\(UUID().uuidString)"), preferences: p, taps: TapQueue(directory: cache.directory))
        XCTAssertTrue(p.isEnabled("wd_1"))
    }

    // MARK: DefinitionDirectory

    private func tempCache() -> SnapshotCache {
        SnapshotCache(directory: FileManager.default.temporaryDirectory.appendingPathComponent("widgfred-test-\(UUID().uuidString)"))
    }

    private func store(paired: Bool) throws -> CredentialStore {
        let s = CredentialStore(storage: InMemorySecretStorage())
        if paired { try s.save(Credentials(apiBaseURL: "http://localhost:8787", deviceId: "dev_1", token: "t")) }
        return s
    }

    private let stubbedClient: @Sendable (Credentials) throws -> APIClient = { credentials in
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        return try APIClient(credentials: credentials, session: URLSession(configuration: config))
    }

    func testDirectoryLoadsFromAPIAndCaches() async throws {
        StubURLProtocol.install { _ in (200, [:], Data(#"[{"id":"wd_1","name":"A","version":1,"families":["systemSmall"],"home":"main"}]"#.utf8)) }
        let cache = tempCache()
        defer { cache.wipe() }
        let list = await DefinitionDirectory.load(credentials: try store(paired: true), cache: cache, makeClient: stubbedClient)
        XCTAssertEqual(list.map(\.id), ["wd_1"])
        XCTAssertEqual(cache.loadDefinitions()?.definitions.first?.home, "main")
    }

    func testDirectoryFallsBackToCacheOnNetworkError() async throws {
        StubURLProtocol.install { _ in (500, [:], Data()) }
        let cache = tempCache()
        defer { cache.wipe() }
        cache.storeDefinitions([DefinitionSummary(id: "wd_c", name: "Cached", version: 1, families: [])])
        let list = await DefinitionDirectory.load(credentials: try store(paired: true), cache: cache, makeClient: stubbedClient)
        XCTAssertEqual(list.map(\.id), ["wd_c"])
    }

    func testDirectoryUnpairedUsesCache() async throws {
        let cache = tempCache()
        defer { cache.wipe() }
        cache.storeDefinitions([DefinitionSummary(id: "wd_c", name: "Cached", version: 1, families: [])])
        let list = await DefinitionDirectory.load(credentials: try store(paired: false), cache: cache, makeClient: stubbedClient)
        XCTAssertEqual(list.map(\.id), ["wd_c"])
    }

    func testDirectoryRevokedWipesAndReturnsEmpty() async throws {
        StubURLProtocol.install { _ in (401, [:], Data()) }
        let cache = tempCache()
        defer { cache.wipe() }
        cache.storeDefinitions([DefinitionSummary(id: "wd_c", name: "Cached", version: 1, families: [])])
        let creds = try store(paired: true)
        let prefs = prefs()
        prefs.setEnabled(false, for: "wd_c")
        let list = await DefinitionDirectory.load(
            credentials: creds, cache: cache, state: SharedState(suiteName: "widgfred-test-\(UUID().uuidString)"),
            preferences: prefs, makeClient: stubbedClient
        )
        XCTAssertTrue(list.isEmpty)
        XCTAssertNil(creds.load())
        XCTAssertNil(cache.loadDefinitions())
        XCTAssertTrue(prefs.isEnabled("wd_c"))
    }

    // Cache-first (R4-001): the intent pickers answer from the cache and refresh in the background.
    private final class Scheduled: @unchecked Sendable {
        private let lock = NSLock()
        private var jobs: [@Sendable () async -> Void] = []
        func add(_ job: @escaping @Sendable () async -> Void) { lock.withLock { jobs.append(job) } }
        var count: Int { lock.withLock { jobs.count } }
        func runAll() async { for job in lock.withLock({ jobs }) { await job() } }
    }

    func testCacheFirstAnswersFromCacheAndRefreshesInTheBackground() async throws {
        StubURLProtocol.install { _ in (200, [:], Data(#"[{"id":"wd_new","name":"New","version":2,"families":[]}]"#.utf8)) }
        let cache = tempCache()
        defer { cache.wipe() }
        cache.storeDefinitions([DefinitionSummary(id: "wd_c", name: "Cached", version: 1, families: [])])
        let scheduled = Scheduled()
        let list = await DefinitionDirectory.cacheFirst(
            credentials: try store(paired: true), cache: cache, makeClient: stubbedClient, background: scheduled.add
        )
        XCTAssertEqual(list.map(\.id), ["wd_c"])
        XCTAssertEqual(StubURLProtocol.seen.count, 0, "no request before the background refresh")
        XCTAssertEqual(scheduled.count, 1)
        await scheduled.runAll()
        XCTAssertEqual(StubURLProtocol.seen.count, 1)
        XCTAssertEqual(cache.loadDefinitions()?.definitions.map(\.id), ["wd_new"])
    }

    func testCacheFirstFetchesWhenTheCacheIsEmpty() async throws {
        StubURLProtocol.install { _ in (200, [:], Data(#"[{"id":"wd_new","name":"New","version":2,"families":[]}]"#.utf8)) }
        let cache = tempCache()
        defer { cache.wipe() }
        let scheduled = Scheduled()
        let list = await DefinitionDirectory.cacheFirst(
            credentials: try store(paired: true), cache: cache, makeClient: stubbedClient, background: scheduled.add
        )
        XCTAssertEqual(list.map(\.id), ["wd_new"])
        XCTAssertEqual(scheduled.count, 0)
        XCTAssertEqual(cache.loadDefinitions()?.definitions.map(\.id), ["wd_new"])
    }

    func testCacheFirstWithAnEmptyCachedListFetches() async throws {
        StubURLProtocol.install { _ in (200, [:], Data(#"[{"id":"wd_new","name":"New","version":2,"families":[]}]"#.utf8)) }
        let cache = tempCache()
        defer { cache.wipe() }
        cache.storeDefinitions([])
        let list = await DefinitionDirectory.cacheFirst(
            credentials: try store(paired: true), cache: cache, makeClient: stubbedClient, background: { _ in }
        )
        XCTAssertEqual(list.map(\.id), ["wd_new"])
    }

    func testCacheFirstUnpairedDoesNotRefresh() async throws {
        let cache = tempCache()
        defer { cache.wipe() }
        cache.storeDefinitions([DefinitionSummary(id: "wd_c", name: "Cached", version: 1, families: [])])
        let scheduled = Scheduled()
        let list = await DefinitionDirectory.cacheFirst(
            credentials: try store(paired: false), cache: cache, makeClient: stubbedClient, background: scheduled.add
        )
        XCTAssertEqual(list.map(\.id), ["wd_c"])
        XCTAssertEqual(scheduled.count, 0)
    }

    func testIntentRoutesAreOnlyForDefinitionsWithAMainView() {
        let withHome = DefinitionSummary(id: "wd_1", name: "A", version: 1, families: [], home: "main")
        let without = DefinitionSummary(id: "wd_2", name: "B", version: 1, families: [])
        XCTAssertEqual(DefinitionDirectory.withMainView([withHome, without]).map(\.id), ["wd_1"])
        XCTAssertEqual(withHome.homeTarget?.screen, "main")
        XCTAssertEqual(withHome.homeTarget?.definitionId, "wd_1")
        XCTAssertEqual(withHome.homeTarget?.params, [:])
    }

    // MARK: Icon renderer

    @MainActor
    func testIconRendererProduces1024Png() throws {
        let icon = AppIcon(id: "wd_1", name: "Habits", app: AppIdentity(icon: "flame", color: "orange", home: nil))
        let data = try XCTUnwrap(AppIconRenderer.pngData(icon: icon))
        XCTAssertEqual(Array(data.prefix(8)), [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A], "PNG signature")
        let source = try XCTUnwrap(CGImageSourceCreateWithData(data as CFData, nil))
        let image = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil))
        XCTAssertEqual(image.width, 1024)
        XCTAssertEqual(image.height, 1024)
        XCTAssertEqual(AppIconRenderer.pixelSize, 1024)
    }

    @MainActor
    func testIconRendererLetterAndFile() throws {
        let icon = AppIcon(id: "wd_1", name: "Weather", app: nil)
        let url = try XCTUnwrap(AppIconRenderer.writePNG(icon: icon, name: "Weather / Now"))
        defer { try? FileManager.default.removeItem(at: url) }
        XCTAssertEqual(url.pathExtension, "png")
        XCTAssertFalse(url.lastPathComponent.contains("/"))
        let source = try XCTUnwrap(CGImageSourceCreateWithURL(url as CFURL, nil))
        XCTAssertEqual(CGImageSourceCreateImageAtIndex(source, 0, nil)?.width, 1024)
    }
}
