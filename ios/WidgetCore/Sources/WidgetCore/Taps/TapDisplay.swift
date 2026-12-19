import Foundation

/// The small note a widget or screen shows next to its content while taps wait.
public enum PendingMark: Equatable, Sendable {
    case none
    /// The root shown is the variant of the one queued tap: "Not synced".
    case notSynced
    /// The cached root is shown and `n` entries wait: "N changes waiting".
    case waiting(Int)

    public var text: String? {
        switch self {
        case .none: nil
        case .notSynced: TapWording.notSyncedMark
        case .waiting(let n): "\(n) \(n == 1 ? "change" : "changes") waiting"
        }
    }
}

public struct TapDisplayChoice: Equatable, Sendable {
    public var root: Node
    public var mark: PendingMark

    public init(root: Node, mark: PendingMark) { self.root = root; self.mark = mark }
}

/// Which root to show while taps wait in the queue (plan S5, S6). One function for widgets and for mini-app screens
/// (a screen passes the snapshot it already loaded; screens aren't cached on the phone).
///
/// The variant root plus "Not synced" only when it is certain to be right: exactly one entry is queued for the
/// definition, it carries a `variant` the snapshot has, and the snapshot's `day` equals the tap's `day` (a snapshot
/// from the day before the tap, e.g. offline across midnight, would show yesterday's numbers with today's tap).
/// Anything else shows the given root and how many entries wait.
public enum TapDisplay {
    public static func choose(root: Node, variants: [String: SnapshotVariant]?, day: String?, pending: [QueuedTap]) -> TapDisplayChoice {
        guard !pending.isEmpty else { return TapDisplayChoice(root: root, mark: .none) }
        if pending.count == 1, let tap = pending.first, tap.kind != .undo,
           let key = tap.variant, let variant = variants?[key],
           let tapDay = tap.day, let day, tapDay == day {
            return TapDisplayChoice(root: variant.root, mark: .notSynced)
        }
        return TapDisplayChoice(root: root, mark: .waiting(pending.count))
    }

    public static func choose(for snapshot: Snapshot, pending: [QueuedTap]) -> TapDisplayChoice {
        choose(root: snapshot.root, variants: snapshot.variants, day: snapshot.day, pending: pending)
    }

    public static func choose(for screen: ScreenSnapshot, pending: [QueuedTap]) -> TapDisplayChoice {
        choose(root: screen.root, variants: screen.variants, day: screen.day, pending: pending)
    }
}

/// The words of offline taps and Undo.
public enum TapWording {
    public static let undoLabel = "Undo"
    public static let undoAccessibilityLabel = "Undo the last change"
    public static let notSyncedMark = "Not synced"
    /// The mini-app bar after a tap.
    public static let saved = "Saved"
    public static let savedOffline = "Saved on this phone. It will sync when you're back online"
    public static let undoChangedSince = "Can't undo, it changed since"
    public static let undoTooLate = "Too late to undo"
    /// The tap couldn't even be saved on this phone (the queue file can't be written).
    public static let couldntSaveHere = "Couldn't save. Try again."
    /// How long the mini-app bar stays.
    public static let barDuration: TimeInterval = 5
}
