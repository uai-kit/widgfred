import SwiftUI
import WidgetCore
import WidgetKit

struct HomeWidget: Widget {
    static let kind = "HomeWidget"

    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: Self.kind, intent: SelectDefinitionIntent.self, provider: HomeProvider()) { entry in
            HomeEntryView(entry: entry)
        }
        .configurationDisplayName("widgfred")
        .description("Shows a widget you designed in the widgfred builder.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryCircular, .accessoryRectangular, .accessoryInline])
        // fullBleed can't be toggled per entry, so system margins are always off and SnapshotView
        // applies the standard 16 pt margin itself (see SnapshotView docs).
        .contentMarginsDisabled()
        .widgfredPushHandler()
    }
}

struct HomeEntryView: View {
    let entry: HomeEntry
    @Environment(\.widgetFamily) private var widgetFamily

    private var family: Family { Family(widgetFamily: widgetFamily) ?? .systemSmall }

    var body: some View {
        if family.isAccessory, !entry.isSnapshot {
            AccessoryMessageView(content: entry.content, family: family)
        } else {
            homeScreen
        }
    }

    @ViewBuilder
    private var homeScreen: some View {
        switch entry.content {
        case .snapshot(let snapshot):
            SnapshotView(snapshot: snapshot, mode: .widget)
                .environment(\.checkStrategy, .widget(definitionId: snapshot.definitionId))
                .environment(\.changeStrategy, .widget(definitionId: snapshot.definitionId))
                .redacted(reason: entry.isPlaceholder ? .placeholder : [])
                .modifier(EntryMarks(entry: entry, family: family))
        case .unpaired:
            MessageView(icon: "iphone.and.arrow.forward", title: "Open widgfred to pair")
        case .unconfigured:
            MessageView(icon: "hand.tap", title: "Choose a widget", detail: "Touch and hold, then Edit Widget.")
        case .unavailable(let message):
            MessageView(icon: "rectangle.dashed", title: message)
        case .turnedOff(let name):
            MessageView(icon: "power", title: "\(name) is turned off", detail: "Turn it on in Widgfred")
        case .error(let message):
            MessageView(icon: "wifi.exclamationmark", title: message)
        }
    }
}

/// Undo, "Not synced" and "as of": in the corners, or side by side at the top centre of the round Lock Screen size
/// (`AccessoryRules.markPlacement`), whose corners are clipped away.
private struct EntryMarks: ViewModifier {
    let entry: HomeEntry
    let family: Family

    func body(content: Content) -> some View {
        switch AccessoryRules.markPlacement(family: family) {
        case .topCenter:
            content.overlay(alignment: .top) {
                HStack(spacing: 3) {
                    if let undo = entry.undo, !entry.isPlaceholder, AccessoryRules.undo(family: family) != .hidden {
                        UndoButton(undo: undo, compact: true)
                    }
                    if let text = entry.mark.text, AccessoryRules.pendingMark(family: family) != .hidden {
                        MarkGlyph(symbol: AccessoryRules.pendingGlyph, label: text)
                    }
                    if entry.isStale, entry.undo == nil, entry.asOf != nil, AccessoryRules.staleIndicator(family: family) != .hidden {
                        MarkGlyph(symbol: AccessoryRules.staleGlyph, label: "Not updated recently")
                    }
                }
                .padding(.top, 4)
            }
        case .corners:
            corners(content)
        }
    }

    private func corners(_ content: Content) -> some View {
        content
                .overlay(alignment: .bottomTrailing) {
                    // The Undo window is right after a tap, so the data is fresh; one chip at a time on the edges.
                    if entry.isStale, entry.undo == nil, let asOf = entry.asOf {
                        switch AccessoryRules.staleIndicator(family: family) {
                        case .chip: StaleChip(asOf: asOf)
                        case .glyph: MarkGlyph(symbol: AccessoryRules.staleGlyph, label: "Not updated recently")
                        case .hidden: EmptyView()
                        }
                    }
                }
                .overlay(alignment: .topTrailing) {
                    if let text = entry.mark.text {
                        switch AccessoryRules.pendingMark(family: family) {
                        case .chip: PendingChip(text: text)
                        case .glyph: MarkGlyph(symbol: AccessoryRules.pendingGlyph, label: text)
                        case .hidden: EmptyView()
                        }
                    }
                }
                // Top, not bottom: tap buttons (+, −, check marks) usually sit on the bottom row.
                .overlay(alignment: .topLeading) {
                    if let undo = entry.undo, !entry.isPlaceholder {
                        switch AccessoryRules.undo(family: family) {
                        case .chip: UndoButton(undo: undo)
                        case .glyph: UndoButton(undo: undo, compact: true)
                        case .hidden: EmptyView()
                        }
                    }
                }
    }
}

private struct StaleChip: View {
    let asOf: Date

    var body: some View {
        Text("as of \(asOf, format: .dateTime.hour().minute())")
            .font(.system(size: 9, weight: .medium))
            .foregroundStyle(.secondary)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(.thinMaterial, in: Capsule())
            .padding(6)
    }
}

/// "Not synced" or "N changes waiting": taps saved on this phone that the server doesn't have yet.
private struct PendingChip: View {
    let text: String

    var body: some View {
        Label(text, systemImage: "icloud.slash")
            .font(.caption2.weight(.semibold))
            .dynamicTypeSize(...DynamicTypeSize.xLarge)
            .foregroundStyle(.secondary)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(.thinMaterial, in: Capsule())
            .padding(6)
    }
}

/// A Lock Screen round size has no room for chips: a small symbol in the corner instead.
private struct MarkGlyph: View {
    let symbol: String
    let label: String

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: 9, weight: .semibold))
            .accessibilityLabel(label)
            .padding(2)
    }
}

/// Undoes the latest tap of the definition; shown for 60 s after it. `compact`: the symbol alone (Lock Screen round).
private struct UndoButton: View {
    let undo: LastTap
    var compact = false

    var body: some View {
        Button(intent: UndoTapIntent(definitionId: undo.definitionId, requestId: undo.requestId)) {
            if compact {
                Image(systemName: AccessoryRules.undoGlyph)
                    .font(.system(size: 10, weight: .bold))
                    .padding(3)
            } else {
                Label(TapWording.undoLabel, systemImage: AccessoryRules.undoGlyph)
                    .font(.system(size: 11, weight: .semibold))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(.thinMaterial, in: Capsule())
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(TapWording.undoAccessibilityLabel)
        .padding(compact ? 0 : 6)
    }
}

private extension HomeEntry {
    var isSnapshot: Bool {
        if case .snapshot = content { return true }
        return false
    }
}

private struct MessageView: View {
    let icon: String
    let title: String
    var detail: String?

    var body: some View {
        VStack(spacing: 6) {
            Image(systemName: icon).font(.title2).foregroundStyle(.tint)
            Text(title).font(.subheadline.weight(.semibold)).multilineTextAlignment(.center)
            if let detail { Text(detail).font(.caption2).foregroundStyle(.secondary).multilineTextAlignment(.center) }
        }
        .padding(8)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .containerBackground(.fill.tertiary, for: .widget)
    }
}
