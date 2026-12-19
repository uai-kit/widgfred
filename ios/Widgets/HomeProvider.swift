import SwiftUI
import WidgetCore
import WidgetKit

struct HomeEntry: TimelineEntry {
    enum Content {
        case unpaired
        case unconfigured
        case unavailable(String)
        /// The app is turned off in Widgfred (S5): carries its name.
        case turnedOff(String)
        case error(String)
        case snapshot(Snapshot)
    }

    var date: Date
    let content: Content
    /// When the data was last confirmed current by the server.
    var asOf: Date?
    /// Show the small "as of HH:mm" indicator.
    var isStale = false
    var isPlaceholder = false
    /// Taps saved on this phone and not sent yet: "Not synced" (the root is the tap's variant) or "N changes waiting".
    var mark: PendingMark = .none
    /// The latest tap of the definition, while its 60 s Undo window is open.
    var undo: LastTap?
}

extension Family {
    init?(_ family: WidgetFamily) {
        switch family {
        case .systemSmall: self = .systemSmall
        case .systemMedium: self = .systemMedium
        case .systemLarge: self = .systemLarge
        default: return nil
        }
    }
}

struct HomeProvider: AppIntentTimelineProvider {
    typealias Entry = HomeEntry
    typealias Intent = SelectDefinitionIntent

    func placeholder(in context: Context) -> HomeEntry {
        let family = Family(context.family) ?? .systemSmall
        return HomeEntry(date: Date(), content: .snapshot(PlaceholderSnapshot.make(family: family)), isPlaceholder: true)
    }

    func snapshot(for configuration: SelectDefinitionIntent, in context: Context) async -> HomeEntry {
        let now = Date()
        let family = Family(context.family) ?? .systemSmall
        guard CredentialStore.shared.load() != nil else {
            // Widget gallery preview before pairing: show the bundled placeholder rather than an error.
            return context.isPreview ? placeholder(in: context) : HomeEntry(date: now, content: .unpaired)
        }
        if let definition = configuration.definition, !AppPreferences.shared.isEnabled(definition.id) {
            return HomeEntry(date: now, content: .turnedOff(definition.name))
        }
        if let definition = configuration.definition,
           let cached = SnapshotCache.shared.load(definitionId: definition.id, family: family) {
            return Self.entry(cached.snapshot, confirmedAt: cached.fetchedAt, now: now)
        }
        return context.isPreview ? placeholder(in: context) : HomeEntry(date: now, content: .unconfigured)
    }

    func timeline(for configuration: SelectDefinitionIntent, in context: Context) async -> Timeline<HomeEntry> {
        let now = Date()
        let retry = now.addingTimeInterval(Freshness.minimumFallback)

        guard let creds = CredentialStore.shared.load() else {
            // The app reloads all timelines right after pairing, so this is only a safety net.
            return Timeline(entries: [HomeEntry(date: now, content: .unpaired)], policy: .after(now.addingTimeInterval(30 * 60)))
        }
        guard let family = Family(context.family) else {
            return Timeline(entries: [HomeEntry(date: now, content: .unavailable("Size not supported"))], policy: .never)
        }
        guard let definition = configuration.definition else {
            // Editing the widget reloads it, so no refresh is needed until then.
            return Timeline(entries: [HomeEntry(date: now, content: .unconfigured)], policy: .never)
        }
        guard AppPreferences.shared.isEnabled(definition.id) else {
            // Turned off: show it and fetch nothing. Turning it back on in the app reloads the timelines.
            return Timeline(entries: [HomeEntry(date: now, content: .turnedOff(definition.name))], policy: .never)
        }

        // Older taps saved on this phone go out first, so the fetch below already includes them.
        await TapSender.shared.flush(definitionId: definition.id, now: now)
        guard CredentialStore.shared.load() != nil else {
            // The flush met a revoked credential and wiped local data.
            return Timeline(entries: [HomeEntry(date: now, content: .unpaired)], policy: .after(now.addingTimeInterval(30 * 60)))
        }

        let cache = SnapshotCache.shared
        let cached = cache.load(definitionId: definition.id, family: family)

        do {
            let client = try APIClient(credentials: creds)
            // The snapshot GET also registers this (device, definition, family) instance server-side.
            switch try await client.snapshot(definitionId: definition.id, family: family, etag: cached?.etag) {
            case .modified(let snapshot, let etag):
                cache.store(snapshot, etag: etag, fetchedAt: now)
                return Self.timeline(snapshot, confirmedAt: now, now: now)
            case .notModified:
                // 304/204: keep the cache, but record that the server confirmed it.
                if let cached {
                    cache.touch(definitionId: definition.id, family: family, at: now)
                    return Self.timeline(cached.snapshot, confirmedAt: now, now: now)
                }
                return Timeline(entries: [HomeEntry(date: now, content: .error("No data yet"))], policy: .after(retry))
            }
        } catch APIError.revoked {
            Session.wipeLocalData()
            return Timeline(entries: [HomeEntry(date: now, content: .unpaired)], policy: .after(now.addingTimeInterval(30 * 60)))
        } catch APIError.notFound {
            // Unpublished, or this definition has no layout for this family.
            return Timeline(
                entries: [HomeEntry(date: now, content: .unavailable("\(definition.name) isn't available in this size"))],
                policy: .after(now.addingTimeInterval(60 * 60))
            )
        } catch {
            // Network/server error: keep showing the cache; the stale chip appears once it ages out.
            if let cached {
                var timeline = Self.timeline(cached.snapshot, confirmedAt: cached.fetchedAt, now: now)
                timeline = Timeline(entries: timeline.entries, policy: .after(retry))
                return timeline
            }
            return Timeline(entries: [HomeEntry(date: now, content: .error("Can't reach widgfred"))], policy: .after(retry))
        }
    }

    // MARK: Entries

    static func entry(_ snapshot: Snapshot, confirmedAt: Date, now: Date) -> HomeEntry {
        let plan = Freshness.plan(snapshot: snapshot, confirmedAt: confirmedAt, now: now)
        let (shown, mark) = displayed(snapshot)
        var entry = HomeEntry(date: now, content: .snapshot(shown), asOf: confirmedAt, isStale: plan.isStaleNow, mark: mark)
        entry.undo = TapQueue.shared.lastTap(definitionId: snapshot.definitionId, now: now)
        return entry
    }

    /// The snapshot as the widget shows it with the taps still queued on this phone (plan S5): the tap's variant root with
    /// "Not synced", or the cached root with "N changes waiting".
    static func displayed(_ snapshot: Snapshot) -> (Snapshot, PendingMark) {
        let choice = TapQueue.shared.display(for: snapshot)
        var shown = snapshot
        shown.root = choice.root
        return (shown, choice.mark)
    }

    /// Adds the Undo button to the entries inside the tap's 60 s window, plus an entry at its end without it (plan S6).
    static func addingUndo(_ entries: [HomeEntry], last: LastTap?) -> [HomeEntry] {
        guard let last else { return entries }
        var result = entries.map { entry -> HomeEntry in
            var entry = entry
            if entry.date < last.expiresAt { entry.undo = last }
            return entry
        }
        if let current = entries.last(where: { $0.date <= last.expiresAt }), !entries.contains(where: { $0.date == last.expiresAt }) {
            var off = current
            off.date = last.expiresAt
            off.undo = nil
            result.append(off)
            result.sort { $0.date < $1.date }
        }
        return result
    }

    /// A fresh entry now and, if it's going to age out before the reload, a second "stale" entry so the
    /// "as of" chip shows up even if the reload never happens.
    static func timeline(_ snapshot: Snapshot, confirmedAt: Date, now: Date) -> Timeline<HomeEntry> {
        let plan = Freshness.plan(snapshot: snapshot, confirmedAt: confirmedAt, now: now)
        let (shown, mark) = displayed(snapshot)
        var entries = [HomeEntry(date: now, content: .snapshot(shown), asOf: confirmedAt, isStale: plan.isStaleNow, mark: mark)]
        if let staleAt = plan.staleAt {
            entries.append(HomeEntry(date: staleAt, content: .snapshot(shown), asOf: confirmedAt, isStale: true, mark: mark))
        }
        entries = addingUndo(entries, last: TapQueue.shared.lastTap(definitionId: snapshot.definitionId, now: now))
        return Timeline(entries: entries, policy: .after(plan.reloadAt))
    }
}
