import Foundation

// Lock Screen (accessory) families: the platform-neutral rules. SwiftUI and WidgetKit code that uses them lives in
// Render/AccessoryViews.swift; everything here is plain data so it can be unit-tested on macOS.

/// What a widget entry shows (moved from the Widgets target's `HomeEntry.Content`).
public enum WidgetEntryContent: Equatable, Sendable {
    case unpaired
    case unconfigured
    case unavailable(String)
    /// The app is turned off in Widgfred (S5): carries its name.
    case turnedOff(String)
    case error(String)
    case snapshot(Snapshot)
}

/// What an entry state looks like in a Lock Screen size.
public enum AccessoryMessage: Equatable, Sendable {
    /// The app glyph alone (the round size has no room for words).
    case appGlyph
    case words(String)

    /// SF Symbol of the app glyph.
    public static let glyphSymbol = "sparkles"

    /// The message of a non-snapshot state in an accessory family; nil for a snapshot or a Home Screen family.
    public static func text(for content: WidgetEntryContent, family: Family) -> AccessoryMessage? {
        guard family.isAccessory, let (rectangle, inline) = words(for: content) else { return nil }
        switch family {
        case .accessoryCircular: return .appGlyph
        case .accessoryRectangular: return .words(rectangle)
        case .accessoryInline: return .words(inline)
        case .systemSmall, .systemMedium, .systemLarge: return nil
        }
    }

    /// What VoiceOver reads for the round size's glyph: the words the rectangle shows.
    public static func accessibilityLabel(for content: WidgetEntryContent) -> String? {
        words(for: content)?.rectangle
    }

    private static func words(for content: WidgetEntryContent) -> (rectangle: String, inline: String)? {
        switch content {
        case .snapshot: nil
        case .unpaired, .unconfigured, .error: ("Open Widgfred", "Widgfred")
        case .unavailable: ("Not available in this size", "Not available")
        case .turnedOff(let name): ("\(name) is off", "\(name) is off")
        }
    }
}

/// Where the marks (Undo, "Not synced", "as of") sit on a widget.
public enum MarkPlacement: Equatable, Sendable {
    /// Undo top-left, "Not synced" top-right, "as of" bottom-right.
    case corners
    /// Side by side at the top centre: the round size is clipped to a circle, so its corners don't show.
    case topCenter
}

/// How a small note (a mark or the stale indicator) shows in a family.
public enum AccessoryMark: Equatable, Sendable {
    case hidden
    /// A small glyph alone.
    case glyph
    /// The usual Home Screen chip.
    case chip
}

public struct TextLimits: Equatable, Sendable {
    public var lineLimit: Int?
    public var minScale: Double?
}

public enum AccessoryRules {
    public static let staleGlyph = "clock"
    public static let pendingGlyph = "icloud.slash"
    public static let undoGlyph = "arrow.uturn.backward"

    /// `AccessoryWidgetBackground` is drawn in the round and rectangle sizes when the flag is on, never inline.
    public static func drawsBackdrop(family: Family, lockScreenBackground: Bool) -> Bool {
        switch family {
        case .accessoryCircular, .accessoryRectangular: lockScreenBackground
        case .accessoryInline, .systemSmall, .systemMedium, .systemLarge: false
        }
    }

    /// The "Not synced" / "N changes waiting" mark.
    public static func pendingMark(family: Family) -> AccessoryMark { mark(family) }

    /// The Undo button.
    public static func undo(family: Family) -> AccessoryMark { mark(family) }

    /// The "as of HH:mm" chip.
    public static func staleIndicator(family: Family) -> AccessoryMark { mark(family) }

    public static func markPlacement(family: Family) -> MarkPlacement {
        family == .accessoryCircular ? .topCenter : .corners
    }

    private static func mark(_ family: Family) -> AccessoryMark {
        switch family {
        case .accessoryInline: .hidden
        case .accessoryCircular: .glyph
        case .accessoryRectangular, .systemSmall, .systemMedium, .systemLarge: .chip
        }
    }

    /// Text defaults for a family (a node's own `lineLimit` / `minScale` win): the rectangle wraps to 3 lines and
    /// shrinks a little, the circle shrinks more; inline is truncated by the system.
    public static func textLimits(family: Family?) -> TextLimits {
        switch family {
        case .accessoryRectangular: TextLimits(lineLimit: 3, minScale: 0.7)
        case .accessoryCircular: TextLimits(lineLimit: nil, minScale: 0.5)
        default: TextLimits(lineLimit: nil, minScale: nil)
        }
    }
}

/// The one-line Lock Screen widget: an optional icon and one text. Taps and buttons on the nodes are dropped.
public struct InlineContent: Equatable, Sendable {
    public var icon: IconNode?
    public var text: TextNode?

    /// Flattens a tree to its first icon and first text (visible nodes only); nil when it has neither.
    public init?(flattening root: Node) {
        var icon: IconNode?
        var text: TextNode?
        Self.collect(root, icon: &icon, text: &text)
        guard icon != nil || text != nil else { return nil }
        self.icon = icon; self.text = text
    }

    /// The static text, empty for a live date.
    public var plainText: String { text?.text ?? "" }

    private static func collect(_ node: Node, icon: inout IconNode?, text: inout TextNode?) {
        guard let common = node.common, common.hidden != true else { return }
        switch node {
        case .icon(var n):
            if icon == nil { n.common = CommonProps(); icon = n }
        case .text(var n):
            if text == nil { n.common = CommonProps(); text = n }
        default:
            for child in node.childNodes { collect(child, icon: &icon, text: &text) }
        }
    }
}

/// How the app page previews a family (`ios/App/GalleryView.swift`).
public struct FamilyPreview: Equatable, Sendable {
    public var label: String
    public var shape: FamilyShape
    /// Accessory families show in one grey tint.
    public var greyTint: Bool
    public var drawsBackdrop: Bool
}

extension Family {
    /// Label, outline, tint and backdrop of the app page preview. Lock Screen sizes use the `sizeName` label and their own shape
    /// instead of the 22 pt stroke; Home Screen sizes keep their raw name.
    public func preview(lockScreenBackground: Bool) -> FamilyPreview {
        FamilyPreview(
            label: isAccessory ? sizeName : rawValue,
            shape: frame.shape,
            greyTint: isAccessory,
            drawsBackdrop: AccessoryRules.drawsBackdrop(family: self, lockScreenBackground: lockScreenBackground)
        )
    }
}
