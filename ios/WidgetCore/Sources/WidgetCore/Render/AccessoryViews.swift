import SwiftUI
#if os(iOS)
import WidgetKit
#endif

extension EnvironmentValues {
    /// The family of the snapshot being rendered; accessory families change text defaults (see `AccessoryRules.textLimits`).
    @Entry public var snapshotFamily: Family?
}

extension FamilyShape {
    var anyShape: AnyShape {
        switch self {
        case .circle: AnyShape(Circle())
        case .roundedRectangle(let radius): AnyShape(RoundedRectangle(cornerRadius: CGFloat(radius), style: .continuous))
        case .none: AnyShape(Rectangle())
        }
    }
}

/// The system's soft Lock Screen backdrop. `AccessoryWidgetBackground` only exists on iOS and only means something inside a
/// widget; elsewhere (the app page preview, macOS tests) a plain translucent fill stands in.
public struct AccessoryBackdrop: View {
    let inWidget: Bool

    public init(inWidget: Bool) { self.inWidget = inWidget }

    public var body: some View {
        #if os(iOS)
        if inWidget {
            AccessoryWidgetBackground()
        } else {
            Color.gray.opacity(0.25)
        }
        #else
        Color.gray.opacity(0.25)
        #endif
    }
}

/// The container background of a widget entry in an accessory family (backdrop or nothing).
struct AccessoryContainerBackground: View {
    let family: Family
    let lockScreenBackground: Bool

    var body: some View {
        if AccessoryRules.drawsBackdrop(family: family, lockScreenBackground: lockScreenBackground) {
            AccessoryBackdrop(inWidget: true)
        } else {
            Color.clear
        }
    }
}

/// The one-line widget: icon plus text, no buttons.
struct InlineAccessoryView: View {
    let root: Node

    var body: some View {
        if let flat = InlineContent(flattening: root) {
            if let icon = flat.icon, let text = flat.text {
                Label { InlineText(node: text) } icon: { InlineIcon(node: icon) }
            } else if let text = flat.text {
                InlineText(node: text)
            } else if let icon = flat.icon {
                InlineIcon(node: icon)
            }
        }
    }
}

private struct InlineText: View {
    let node: TextNode

    var body: some View {
        if let iso = node.date, let date = ISODate.parse(iso) {
            Text(date, style: node.dateStyle?.swiftUI ?? .time)
        } else {
            Text(verbatim: node.text ?? "")
        }
    }
}

private struct InlineIcon: View {
    let node: IconNode

    var body: some View {
        Image(systemName: IconMap.sfSymbol(for: node.name) ?? "questionmark.circle")
    }
}

/// A non-snapshot entry state (not paired, not set up, unavailable, off, error) in a Lock Screen size.
public struct AccessoryMessageView: View {
    let content: WidgetEntryContent
    let family: Family
    let lockScreenBackground: Bool

    public init(content: WidgetEntryContent, family: Family, lockScreenBackground: Bool = true) {
        self.content = content; self.family = family; self.lockScreenBackground = lockScreenBackground
    }

    public var body: some View {
        message
            .containerBackground(for: .widget) {
                AccessoryContainerBackground(family: family, lockScreenBackground: lockScreenBackground)
            }
    }

    @ViewBuilder
    private var message: some View {
        switch AccessoryMessage.text(for: content, family: family) {
        case .appGlyph:
            Image(systemName: AccessoryMessage.glyphSymbol)
                .font(.title2)
                .minimumScaleFactor(0.5)
                .accessibilityLabel(AccessoryMessage.accessibilityLabel(for: content) ?? "Widgfred")
        case .words(let words):
            if family == .accessoryInline {
                Text(verbatim: words)
            } else {
                Text(verbatim: words)
                    .font(.headline)
                    .lineLimit(3)
                    .minimumScaleFactor(0.7)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            }
        case nil:
            EmptyView()
        }
    }
}
