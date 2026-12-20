import SwiftUI

/// Renders one schema node (recursively). Hidden and unsupported nodes render nothing.
public struct NodeView: View {
    public let node: Node

    public init(node: Node) { self.node = node }

    public var body: some View {
        if let common = node.common, common.hidden != true {
            NodeContent(node: node)
                .modifier(CommonModifier(props: common))
                .modifier(OpenModifier(open: common.open))
                .modifier(CheckModifier(check: common.check))
                .modifier(ChangeModifier(change: common.change))
        }
    }
}

private struct ChildrenView: View {
    let children: [Node]
    var body: some View {
        ForEach(children.indices, id: \.self) { NodeView(node: children[$0]) }
    }
}

private struct NodeContent: View {
    let node: Node

    var body: some View {
        switch node {
        case .vStack(let n):
            VStack(alignment: n.align?.horizontal ?? .center, spacing: n.spacing.map { CGFloat($0) }) {
                ChildrenView(children: n.children)
            }
        case .hStack(let n):
            HStack(alignment: n.align?.vertical ?? .center, spacing: n.spacing.map { CGFloat($0) }) {
                ChildrenView(children: n.children)
            }
        case .scrollView(let n):
            ScrollView {
                VStack(alignment: n.align?.horizontal ?? .center, spacing: n.spacing.map { CGFloat($0) }) {
                    ChildrenView(children: n.children)
                }
                .frame(maxWidth: .infinity, alignment: (n.align ?? .center).frameAlignment)
            }
        case .zStack(let n):
            ZStack(alignment: n.align?.swiftUI ?? .center) {
                ChildrenView(children: n.children)
            }
        case .spacer(let n):
            Spacer(minLength: n.minLength.map { CGFloat($0) })
        case .divider(let n):
            DividerNodeView(node: n)
        case .text(let n):
            TextNodeView(node: n)
        case .icon(let n):
            IconNodeView(node: n)
        case .gauge(let n):
            GaugeNodeView(node: n)
        case .progress(let n):
            ProgressNodeView(node: n)
        case .chart(let n):
            ChartNodeView(node: n)
        case .shape(let n):
            ShapeNodeView(node: n)
        case .heatmap(let n):
            HeatmapNodeView(node: n)
        case .unsupported:
            EmptyView()
        }
    }
}

private struct DividerNodeView: View {
    let node: DividerNode
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        if let color = node.color {
            Divider().overlay(color.style(scheme))
        } else {
            Divider()
        }
    }
}

private struct TextNodeView: View {
    let node: TextNode
    @Environment(\.colorScheme) private var scheme
    @Environment(\.snapshotFamily) private var family

    var body: some View {
        let limits = AccessoryRules.textLimits(family: family)
        content
            .font(font)
            .schemaForeground(node.color, scheme)
            .lineLimit(node.lineLimit ?? limits.lineLimit)
            .minimumScaleFactor(CGFloat(node.minScale ?? limits.minScale ?? 1))
            .multilineTextAlignment(node.multilineAlign?.textAlignment ?? .leading)
            .contentTransition(node.contentTransition == .numericText ? .numericText() : node.contentTransition == .opacity ? .opacity : .identity)
    }

    @ViewBuilder
    private var content: some View {
        if let iso = node.date {
            // Live-updating by the OS (timer / relative / …): no timeline reload needed.
            if let date = ISODate.parse(iso) {
                Text(date, style: node.dateStyle?.swiftUI ?? .time)
            }
        } else {
            Text(verbatim: node.text ?? "")
        }
    }

    private var font: Font? {
        let weight = node.weight?.swiftUI
        let design = node.design?.swiftUI
        var font: Font
        switch node.font {
        case .style(let style):
            font = .system(style.swiftUI, design: design, weight: weight)
        case .size(let size):
            font = .system(size: CGFloat(size), weight: weight ?? .regular, design: design ?? .default)
        case nil:
            guard weight != nil || design != nil else {
                return node.monospacedDigit == true ? Font.body.monospacedDigit() : nil
            }
            font = .system(.body, design: design, weight: weight)
        }
        if node.monospacedDigit == true { font = font.monospacedDigit() }
        return font
    }
}

private struct IconNodeView: View {
    let node: IconNode
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        Image(systemName: IconMap.sfSymbol(for: node.name) ?? "questionmark.circle")
            .font(.system(size: CGFloat(node.size ?? 17), weight: node.weight?.swiftUI ?? .regular))
            .schemaForeground(node.color, scheme)
    }
}

private struct GaugeNodeView: View {
    let node: GaugeNode
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let lower = node.min ?? 0
        let upper = Swift.max(node.max ?? 1, lower + 0.000_001)
        let value = Swift.min(Swift.max(node.value, lower), upper)
        let gauge = Gauge(value: value, in: lower...upper) {
            Group { if let label = node.label { Text(verbatim: label) } }
        } currentValueLabel: {
            Group { if let label = node.currentValueLabel { Text(verbatim: label) } }
        }
        .tint(node.color?.solid(scheme))

        switch node.style ?? .circular {
        case .circular: gauge.gaugeStyle(.accessoryCircular)
        case .linear: gauge.gaugeStyle(.linearCapacity)
        }
    }
}

private struct ProgressNodeView: View {
    let node: ProgressNode
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        ProgressView(value: Swift.min(Swift.max(node.value, 0), 1), total: 1) {
            Group { if let label = node.label { Text(verbatim: label) } }
        }
        .tint(node.color?.solid(scheme))
    }
}

private struct ShapeNodeView: View {
    let node: ShapeNode
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        switch node.shape {
        case .rectangle: fill(Rectangle())
        case .roundedRectangle: fill(RoundedRectangle(cornerRadius: CGFloat(node.radius ?? 8), style: .continuous))
        case .circle: fill(Circle())
        case .capsule: fill(Capsule())
        }
    }

    @ViewBuilder
    private func fill<S: Shape>(_ shape: S) -> some View {
        if let color = node.fill { shape.fill(color.style(scheme)) } else { shape.fill() }
    }
}
