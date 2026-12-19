import Foundation

/// Timeline freshness rules shared by the widget and tests.
public enum Freshness {
    public static let minimumReload: TimeInterval = 5 * 60
    public static let minimumFallback: TimeInterval = 15 * 60
    public static let defaultFallback: TimeInterval = 60 * 60

    public struct Plan: Equatable, Sendable {
        /// Show the "as of HH:mm" indicator from the first entry on.
        public var isStaleNow: Bool
        /// When a fresh entry turns stale (nil if already stale).
        public var staleAt: Date?
        /// Timeline reload date (`.after(reloadAt)`).
        public var reloadAt: Date
    }

    /// The fallback interval is inferred from the snapshot (`nextRefresh - generatedAt`, i.e. the
    /// definition's fallbackIntervalMinutes), clamped to ≥ 15 min.
    ///
    /// `confirmedAt` is the last time the server confirmed the snapshot is current (fetch or 304). Staleness
    /// is measured from that moment rather than from `nextRefresh`, because an unchanged snapshot keeps its
    /// old `generatedAt`/`nextRefresh` while the server keeps answering 304.
    public static func plan(snapshot: Snapshot, confirmedAt: Date, now: Date) -> Plan {
        var interval = defaultFallback
        if let generated = snapshot.generatedAtDate, let next = snapshot.nextRefreshDate, next > generated {
            interval = max(next.timeIntervalSince(generated), minimumFallback)
        }
        let staleAt = confirmedAt.addingTimeInterval(interval)
        let isStaleNow = now >= staleAt

        var reloadAt = now.addingTimeInterval(interval)
        if let next = snapshot.nextRefreshDate, next >= now.addingTimeInterval(minimumReload) {
            reloadAt = next
        }
        return Plan(isStaleNow: isStaleNow, staleAt: isStaleNow ? nil : staleAt, reloadAt: reloadAt)
    }
}

public enum Session {
    /// Revoked / unpaired: forget the credential, the snapshot cache, shared diagnostics flags, app preferences and
    /// the queued taps.
    public static func wipeLocalData(
        credentials: CredentialStore = .shared, cache: SnapshotCache = .shared, state: SharedState = .shared,
        preferences: AppPreferences = .shared, taps: TapQueue = .shared
    ) {
        credentials.delete()
        cache.wipe()
        state.wipe()
        preferences.wipe()
        taps.wipe()
    }
}
