import SwiftUI
import WidgetKit

/// Renders a `Snapshot`. The same view is used by the widget extension (`.widget`) and by the app's
/// gallery (`.preview`, at real family point sizes), which makes the app the on-device ground truth for
/// the builder preview.
///
/// ## Root `background` and `fullBleed` (known limitation)
/// - `background` → `.containerBackground(for: .widget)` in `.widget` mode; drawn + clipped by hand in `.preview`.
/// - `fullBleed` maps to `.contentMarginsDisabled()` in the spec, but that modifier belongs to the
///   `WidgetConfiguration`, not to a per-entry view, so a snapshot can't toggle it at runtime.
///   Strategy: the widget configuration ALWAYS disables system content margins, and this view applies the
///   standard 16 pt margin itself unless `fullBleed == true` (then content goes edge to edge with
///   `.ignoresSafeArea()`). Hosts must therefore call `.contentMarginsDisabled()` on the configuration.
///   Trade-off: system-adaptive margins (e.g. StandBy, tighter margins on some devices) are not honoured.
public struct SnapshotView: View {
    public enum Mode: Sendable { case widget, preview }

    public let snapshot: Snapshot
    public let mode: Mode

    public init(snapshot: Snapshot, mode: Mode = .preview) {
        self.snapshot = snapshot
        self.mode = mode
    }

    private var fullBleed: Bool { snapshot.fullBleed == true }
    private var background: WidgetColor { snapshot.background ?? .defaultBackground }

    public var body: some View {
        switch mode {
        case .widget:
            content
                .environment(\.isWidgetRendering, true)
                .environment(\.openStrategy, widgetOpenStrategy)
                .widgetURL(snapshot.family == .systemSmall ? snapshot.firstOpen.map { OpenLink.url(snapshot.definitionId, $0) } : nil)
                .containerBackground(for: .widget) { ColorFill(color: background) }
        case .preview:
            let size = snapshot.family.referenceSize
            content
                .frame(width: size.width, height: size.height)
                .background { ColorFill(color: background) }
                .clipShape(RoundedRectangle(cornerRadius: widgetCornerRadius, style: .continuous))
                .environment(\.isWidgetRendering, false)
                .environment(\.openStrategy, .button)
        }
    }

    /// systemSmall supports only a whole-widget tap, so per-node links are off there (`.widgetURL` instead).
    private var widgetOpenStrategy: OpenStrategy {
        snapshot.family == .systemSmall ? .none : .link(definitionId: snapshot.definitionId)
    }

    @ViewBuilder
    private var content: some View {
        if snapshot.isSupported {
            if fullBleed {
                NodeView(node: snapshot.root).ignoresSafeArea()
            } else {
                NodeView(node: snapshot.root).padding(widgetContentMargin)
            }
        } else {
            VStack(spacing: 4) {
                Image(systemName: "arrow.down.app")
                Text(verbatim: "Update widgfred to show this widget").font(.caption).multilineTextAlignment(.center)
            }
            .foregroundStyle(.secondary)
            .padding(widgetContentMargin)
        }
    }
}

/// Minimal snapshot for placeholders and the gallery when nothing is cached.
public enum PlaceholderSnapshot {
    public static func make(family: Family) -> Snapshot {
        Snapshot(
            definitionId: "placeholder", version: 0, family: family,
            generatedAt: "1970-01-01T00:00:00.000Z", hash: "placeholder",
            root: .vStack(VStackNode(align: .leading, spacing: 4, children: [
                .icon(IconNode(name: "sparkles", size: 16, color: .literal(.semantic(.accent)))),
                .text(TextNode(text: "widgfred", font: .style(.headline))),
                .text(TextNode(text: "Your widget appears here", font: .style(.caption), color: .literal(.semantic(.secondary)))),
                .spacer(SpacerNode()),
            ], common: CommonProps(frame: Frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)))),
            nextRefresh: "1970-01-01T00:00:00.000Z"
        )
    }
}
