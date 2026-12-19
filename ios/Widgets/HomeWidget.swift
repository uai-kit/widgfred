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
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        // fullBleed can't be toggled per entry, so system margins are always off and SnapshotView
        // applies the standard 16 pt margin itself (see SnapshotView docs).
        .contentMarginsDisabled()
        .widgfredPushHandler()
    }
}

struct HomeEntryView: View {
    let entry: HomeEntry

    var body: some View {
        switch entry.content {
        case .snapshot(let snapshot):
            SnapshotView(snapshot: snapshot, mode: .widget)
                .environment(\.checkStrategy, .widget(definitionId: snapshot.definitionId))
                .environment(\.changeStrategy, .widget(definitionId: snapshot.definitionId))
                .redacted(reason: entry.isPlaceholder ? .placeholder : [])
                .overlay(alignment: .bottomTrailing) {
                    // The Undo window is right after a tap, so the data is fresh; one chip at a time on the edges.
                    if entry.isStale, entry.undo == nil, let asOf = entry.asOf { StaleChip(asOf: asOf) }
                }
                .overlay(alignment: .topTrailing) {
                    if let text = entry.mark.text { PendingChip(text: text) }
                }
                // Top, not bottom: tap buttons (+, −, check marks) usually sit on the bottom row.
                .overlay(alignment: .topLeading) {
                    if let undo = entry.undo, !entry.isPlaceholder { UndoButton(undo: undo) }
                }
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

/// Undoes the latest tap of the definition; shown for 60 s after it.
private struct UndoButton: View {
    let undo: LastTap

    var body: some View {
        Button(intent: UndoTapIntent(definitionId: undo.definitionId, requestId: undo.requestId)) {
            Label(TapWording.undoLabel, systemImage: "arrow.uturn.backward")
                .font(.system(size: 11, weight: .semibold))
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
                .background(.thinMaterial, in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(TapWording.undoAccessibilityLabel)
        .padding(6)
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
