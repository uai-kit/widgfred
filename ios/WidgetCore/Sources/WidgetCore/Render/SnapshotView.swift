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
///
/// ## Lock Screen families
/// The margin and outline come from `Family.frame` (0 and circle / rounded rectangle / none). The backdrop is
/// `AccessoryWidgetBackground` (a stand-in fill in `.preview`) when `lockScreenBackground` is on, and the system
/// tints everything else. Inline is flattened to icon plus text and has no buttons.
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
                .environment(\.snapshotFamily, snapshot.family)
                .environment(\.openStrategy, widgetOpenStrategy)
                .widgetURL(snapshot.family.usesWholeWidgetTap ? snapshot.firstOpen.map { OpenLink.url(snapshot.definitionId, $0) } : nil)
                .containerBackground(for: .widget) {
                    if snapshot.family.isAccessory {
                        AccessoryContainerBackground(family: snapshot.family, lockScreenBackground: snapshot.drawsLockScreenBackground)
                    } else {
                        ColorFill(color: background)
                    }
                }
        case .preview:
            let size = snapshot.family.referenceSize
            let preview = snapshot.family.preview(lockScreenBackground: snapshot.drawsLockScreenBackground)
            content
                .grayscale(preview.greyTint ? 1 : 0)
                .frame(width: size.width, height: size.height)
                .background {
                    if snapshot.family.isAccessory {
                        if preview.drawsBackdrop { AccessoryBackdrop(inWidget: false) }
                    } else {
                        ColorFill(color: background)
                    }
                }
                .clipShape(preview.shape.anyShape)
                .environment(\.snapshotFamily, snapshot.family)
                .environment(\.isWidgetRendering, false)
                .environment(\.openStrategy, .button)
        }
    }

    /// systemSmall and the Lock Screen sizes support only a whole-widget tap, so per-node links are off there (`.widgetURL` instead).
    private var widgetOpenStrategy: OpenStrategy {
        snapshot.family.usesWholeWidgetTap ? .none : .link(definitionId: snapshot.definitionId)
    }

    @ViewBuilder
    private var content: some View {
        let family = snapshot.family
        if !snapshot.isSupported {
            unsupported
        } else if family == .accessoryInline {
            InlineAccessoryView(root: snapshot.root)
        } else if fullBleed && !family.isAccessory {
            NodeView(node: snapshot.root).ignoresSafeArea()
        } else {
            NodeView(node: snapshot.root).padding(family.frame.margin)
        }
    }

    @ViewBuilder
    private var unsupported: some View {
        switch snapshot.family {
        case .accessoryInline:
            Text(verbatim: "Update Widgfred")
        case .accessoryCircular:
            Image(systemName: "arrow.down.app").foregroundStyle(.secondary)
        case .accessoryRectangular:
            Text(verbatim: "Update Widgfred to show this widget").font(.caption).lineLimit(3).foregroundStyle(.secondary)
        case .systemSmall, .systemMedium, .systemLarge:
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
            root: root(family: family),
            nextRefresh: "1970-01-01T00:00:00.000Z"
        )
    }

    private static func root(family: Family) -> Node {
        switch family {
        case .accessoryCircular:
            // A gauge.
            return .gauge(GaugeNode(value: 0.6, currentValueLabel: "3", style: .circular))
        case .accessoryRectangular:
            // A title-and-value row.
            return .hStack(HStackNode(align: .center, spacing: 4, children: [
                .text(TextNode(text: "widgfred", font: .style(.headline))),
                .spacer(SpacerNode()),
                .text(TextNode(text: "42", font: .style(.title2), weight: .bold)),
            ], common: CommonProps(padding: .all(8), frame: Frame(maxWidth: .infinity, maxHeight: .infinity))))
        case .accessoryInline:
            // An icon and text.
            return .hStack(HStackNode(spacing: 4, children: [
                .icon(IconNode(name: "sparkles")),
                .text(TextNode(text: "widgfred")),
            ]))
        case .systemSmall, .systemMedium, .systemLarge:
            return homeRoot
        }
    }

    private static var homeRoot: Node {
        Node.vStack(VStackNode(align: .leading, spacing: 4, children: [
                .icon(IconNode(name: "sparkles", size: 16, color: .literal(.semantic(.accent)))),
                .text(TextNode(text: "widgfred", font: .style(.headline))),
                .text(TextNode(text: "Your widget appears here", font: .style(.caption), color: .literal(.semantic(.secondary)))),
                .spacer(SpacerNode()),
            ], common: CommonProps(frame: Frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading))))
    }
}
