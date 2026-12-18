import Foundation

// Mirrors `Node` in packages/schema/src/types.ts. One struct per node type; `Node` is decoded by the
// `type` discriminator. Common props are flattened into the same JSON object (`CommonProps(from: decoder)`).
//
// Forward compatibility: an unknown `type` decodes to `.unsupported(type)` (rendered as nothing) instead
// of failing the whole snapshot. Snapshots with a higher `schemaVersion` are handled by `Snapshot.isSupported`.

public indirect enum Node: Equatable, Sendable, Codable {
    case vStack(VStackNode)
    case hStack(HStackNode)
    case scrollView(ScrollViewNode)
    case zStack(ZStackNode)
    case spacer(SpacerNode)
    case divider(DividerNode)
    case text(TextNode)
    case icon(IconNode)
    case gauge(GaugeNode)
    case progress(ProgressNode)
    case chart(ChartNode)
    case shape(ShapeNode)
    case heatmap(HeatmapNode)
    case unsupported(String)

    private enum TypeKey: String, CodingKey { case type }

    public init(from decoder: Decoder) throws {
        let type = try decoder.container(keyedBy: TypeKey.self).decode(String.self, forKey: .type)
        switch type {
        case "VStack": self = .vStack(try VStackNode(from: decoder))
        case "HStack": self = .hStack(try HStackNode(from: decoder))
        case "ScrollView": self = .scrollView(try ScrollViewNode(from: decoder))
        case "ZStack": self = .zStack(try ZStackNode(from: decoder))
        case "Spacer": self = .spacer(try SpacerNode(from: decoder))
        case "Divider": self = .divider(try DividerNode(from: decoder))
        case "Text": self = .text(try TextNode(from: decoder))
        case "Icon": self = .icon(try IconNode(from: decoder))
        case "Gauge": self = .gauge(try GaugeNode(from: decoder))
        case "Progress": self = .progress(try ProgressNode(from: decoder))
        case "Chart": self = .chart(try ChartNode(from: decoder))
        case "Rectangle", "RoundedRectangle", "Circle", "Capsule": self = .shape(try ShapeNode(from: decoder))
        case "Heatmap": self = .heatmap(try HeatmapNode(from: decoder))
        default: self = .unsupported(type)
        }
    }

    public func encode(to encoder: Encoder) throws {
        switch self {
        case .vStack(let n): try n.encode(to: encoder)
        case .hStack(let n): try n.encode(to: encoder)
        case .scrollView(let n): try n.encode(to: encoder)
        case .zStack(let n): try n.encode(to: encoder)
        case .spacer(let n): try n.encode(to: encoder)
        case .divider(let n): try n.encode(to: encoder)
        case .text(let n): try n.encode(to: encoder)
        case .icon(let n): try n.encode(to: encoder)
        case .gauge(let n): try n.encode(to: encoder)
        case .progress(let n): try n.encode(to: encoder)
        case .chart(let n): try n.encode(to: encoder)
        case .shape(let n): try n.encode(to: encoder)
        case .heatmap(let n): try n.encode(to: encoder)
        case .unsupported(let type):
            var c = encoder.container(keyedBy: TypeKey.self)
            try c.encode(type, forKey: .type)
        }
    }

    /// Common props of the node; nil for `.unsupported`.
    public var common: CommonProps? {
        switch self {
        case .vStack(let n): n.common
        case .hStack(let n): n.common
        case .scrollView(let n): n.common
        case .zStack(let n): n.common
        case .spacer(let n): n.common
        case .divider(let n): n.common
        case .text(let n): n.common
        case .icon(let n): n.common
        case .gauge(let n): n.common
        case .progress(let n): n.common
        case .chart(let n): n.common
        case .shape(let n): n.common
        case .heatmap(let n): n.common
        case .unsupported: nil
        }
    }
}

public struct VStackNode: Equatable, Sendable, Codable {
    public var align: HAlign?
    public var spacing: Double?
    public var children: [Node]
    public var common: CommonProps

    public init(align: HAlign? = nil, spacing: Double? = nil, children: [Node], common: CommonProps = .init()) {
        self.align = align; self.spacing = spacing; self.children = children; self.common = common
    }
    private enum Keys: String, CodingKey { case type, align, spacing, children }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        align = try c.decodeIfPresent(HAlign.self, forKey: .align)
        spacing = try c.decodeIfPresent(Double.self, forKey: .spacing)
        children = try c.decodeIfPresent([Node].self, forKey: .children) ?? []
        common = try CommonProps(from: decoder)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode("VStack", forKey: .type)
        try c.encodeIfPresent(align, forKey: .align)
        try c.encodeIfPresent(spacing, forKey: .spacing)
        try c.encode(children, forKey: .children)
        try common.encode(to: encoder)
    }
}

public struct HStackNode: Equatable, Sendable, Codable {
    public var align: VAlign?
    public var spacing: Double?
    public var children: [Node]
    public var common: CommonProps

    public init(align: VAlign? = nil, spacing: Double? = nil, children: [Node], common: CommonProps = .init()) {
        self.align = align; self.spacing = spacing; self.children = children; self.common = common
    }
    private enum Keys: String, CodingKey { case type, align, spacing, children }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        align = try c.decodeIfPresent(VAlign.self, forKey: .align)
        spacing = try c.decodeIfPresent(Double.self, forKey: .spacing)
        children = try c.decodeIfPresent([Node].self, forKey: .children) ?? []
        common = try CommonProps(from: decoder)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode("HStack", forKey: .type)
        try c.encodeIfPresent(align, forKey: .align)
        try c.encodeIfPresent(spacing, forKey: .spacing)
        try c.encode(children, forKey: .children)
        try common.encode(to: encoder)
    }
}

/// Vertical scrolling stack. Screens only: widgets can't scroll.
public struct ScrollViewNode: Equatable, Sendable, Codable {
    public var align: HAlign?
    public var spacing: Double?
    public var children: [Node]
    public var common: CommonProps

    public init(align: HAlign? = nil, spacing: Double? = nil, children: [Node], common: CommonProps = .init()) {
        self.align = align; self.spacing = spacing; self.children = children; self.common = common
    }
    private enum Keys: String, CodingKey { case type, align, spacing, children }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        align = try c.decodeIfPresent(HAlign.self, forKey: .align)
        spacing = try c.decodeIfPresent(Double.self, forKey: .spacing)
        children = try c.decodeIfPresent([Node].self, forKey: .children) ?? []
        common = try CommonProps(from: decoder)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode("ScrollView", forKey: .type)
        try c.encodeIfPresent(align, forKey: .align)
        try c.encodeIfPresent(spacing, forKey: .spacing)
        try c.encode(children, forKey: .children)
        try common.encode(to: encoder)
    }
}

public struct ZStackNode: Equatable, Sendable, Codable {
    public var align: WidgetAlignment?
    public var children: [Node]
    public var common: CommonProps

    public init(align: WidgetAlignment? = nil, children: [Node], common: CommonProps = .init()) {
        self.align = align; self.children = children; self.common = common
    }
    private enum Keys: String, CodingKey { case type, align, children }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        align = try c.decodeIfPresent(WidgetAlignment.self, forKey: .align)
        children = try c.decodeIfPresent([Node].self, forKey: .children) ?? []
        common = try CommonProps(from: decoder)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode("ZStack", forKey: .type)
        try c.encodeIfPresent(align, forKey: .align)
        try c.encode(children, forKey: .children)
        try common.encode(to: encoder)
    }
}

public struct SpacerNode: Equatable, Sendable, Codable {
    public var minLength: Double?
    public var common: CommonProps

    public init(minLength: Double? = nil, common: CommonProps = .init()) {
        self.minLength = minLength; self.common = common
    }
    private enum Keys: String, CodingKey { case type, minLength }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        minLength = try c.decodeIfPresent(Double.self, forKey: .minLength)
        common = try CommonProps(from: decoder)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode("Spacer", forKey: .type)
        try c.encodeIfPresent(minLength, forKey: .minLength)
        try common.encode(to: encoder)
    }
}

public struct DividerNode: Equatable, Sendable, Codable {
    public var color: WidgetColor?
    public var common: CommonProps

    public init(color: WidgetColor? = nil, common: CommonProps = .init()) {
        self.color = color; self.common = common
    }
    private enum Keys: String, CodingKey { case type, color }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        color = try c.decodeIfPresent(WidgetColor.self, forKey: .color)
        common = try CommonProps(from: decoder)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode("Divider", forKey: .type)
        try c.encodeIfPresent(color, forKey: .color)
        try common.encode(to: encoder)
    }
}

public struct TextNode: Equatable, Sendable, Codable {
    public enum ContentTransition: String, Codable, Sendable { case numericText, opacity }

    /// Static text. Either `text` or `date` is set.
    public var text: String?
    /// ISO 8601 date rendered live by the OS with `dateStyle`.
    public var date: String?
    public var dateStyle: DateStyle?
    public var font: FontSpec?
    public var weight: FontWeight?
    public var design: FontDesign?
    public var color: WidgetColor?
    public var lineLimit: Int?
    public var minScale: Double?
    public var monospacedDigit: Bool?
    public var multilineAlign: HAlign?
    public var contentTransition: ContentTransition?
    public var common: CommonProps

    public init(
        text: String? = nil, date: String? = nil, dateStyle: DateStyle? = nil, font: FontSpec? = nil,
        weight: FontWeight? = nil, design: FontDesign? = nil, color: WidgetColor? = nil,
        lineLimit: Int? = nil, minScale: Double? = nil, monospacedDigit: Bool? = nil,
        multilineAlign: HAlign? = nil, contentTransition: ContentTransition? = nil,
        common: CommonProps = .init()
    ) {
        self.text = text; self.date = date; self.dateStyle = dateStyle; self.font = font
        self.weight = weight; self.design = design; self.color = color; self.lineLimit = lineLimit
        self.minScale = minScale; self.monospacedDigit = monospacedDigit
        self.multilineAlign = multilineAlign; self.contentTransition = contentTransition
        self.common = common
    }
    private enum Keys: String, CodingKey {
        case type, text, date, dateStyle, font, weight, design, color, lineLimit, minScale
        case monospacedDigit, multilineAlign, contentTransition
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        text = try c.decodeIfPresent(String.self, forKey: .text)
        date = try c.decodeIfPresent(String.self, forKey: .date)
        dateStyle = try c.decodeIfPresent(DateStyle.self, forKey: .dateStyle)
        font = try c.decodeIfPresent(FontSpec.self, forKey: .font)
        weight = try c.decodeIfPresent(FontWeight.self, forKey: .weight)
        design = try c.decodeIfPresent(FontDesign.self, forKey: .design)
        color = try c.decodeIfPresent(WidgetColor.self, forKey: .color)
        lineLimit = try c.decodeFlexibleInt(forKey: .lineLimit)
        minScale = try c.decodeIfPresent(Double.self, forKey: .minScale)
        monospacedDigit = try c.decodeIfPresent(Bool.self, forKey: .monospacedDigit)
        multilineAlign = try c.decodeIfPresent(HAlign.self, forKey: .multilineAlign)
        contentTransition = try c.decodeIfPresent(ContentTransition.self, forKey: .contentTransition)
        common = try CommonProps(from: decoder)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode("Text", forKey: .type)
        try c.encodeIfPresent(text, forKey: .text)
        try c.encodeIfPresent(date, forKey: .date)
        try c.encodeIfPresent(dateStyle, forKey: .dateStyle)
        try c.encodeIfPresent(font, forKey: .font)
        try c.encodeIfPresent(weight, forKey: .weight)
        try c.encodeIfPresent(design, forKey: .design)
        try c.encodeIfPresent(color, forKey: .color)
        try c.encodeIfPresent(lineLimit, forKey: .lineLimit)
        try c.encodeIfPresent(minScale, forKey: .minScale)
        try c.encodeIfPresent(monospacedDigit, forKey: .monospacedDigit)
        try c.encodeIfPresent(multilineAlign, forKey: .multilineAlign)
        try c.encodeIfPresent(contentTransition, forKey: .contentTransition)
        try common.encode(to: encoder)
    }
}

public struct IconNode: Equatable, Sendable, Codable {
    public var name: String
    public var size: Double?
    public var weight: FontWeight?
    public var color: WidgetColor?
    public var common: CommonProps

    public init(name: String, size: Double? = nil, weight: FontWeight? = nil, color: WidgetColor? = nil, common: CommonProps = .init()) {
        self.name = name; self.size = size; self.weight = weight; self.color = color; self.common = common
    }
    private enum Keys: String, CodingKey { case type, name, size, weight, color }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        name = try c.decode(String.self, forKey: .name)
        size = try c.decodeIfPresent(Double.self, forKey: .size)
        weight = try c.decodeIfPresent(FontWeight.self, forKey: .weight)
        color = try c.decodeIfPresent(WidgetColor.self, forKey: .color)
        common = try CommonProps(from: decoder)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode("Icon", forKey: .type)
        try c.encode(name, forKey: .name)
        try c.encodeIfPresent(size, forKey: .size)
        try c.encodeIfPresent(weight, forKey: .weight)
        try c.encodeIfPresent(color, forKey: .color)
        try common.encode(to: encoder)
    }
}

public struct GaugeNode: Equatable, Sendable, Codable {
    public enum Style: String, Codable, Sendable { case circular, linear }

    public var value: Double
    public var min: Double?
    public var max: Double?
    public var label: String?
    public var currentValueLabel: String?
    public var style: Style?
    public var color: WidgetColor?
    public var common: CommonProps

    public init(
        value: Double, min: Double? = nil, max: Double? = nil, label: String? = nil,
        currentValueLabel: String? = nil, style: Style? = nil, color: WidgetColor? = nil,
        common: CommonProps = .init()
    ) {
        self.value = value; self.min = min; self.max = max; self.label = label
        self.currentValueLabel = currentValueLabel; self.style = style; self.color = color
        self.common = common
    }
    private enum Keys: String, CodingKey { case type, value, min, max, label, currentValueLabel, style, color }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        value = try c.decode(Double.self, forKey: .value)
        min = try c.decodeIfPresent(Double.self, forKey: .min)
        max = try c.decodeIfPresent(Double.self, forKey: .max)
        label = try c.decodeIfPresent(String.self, forKey: .label)
        currentValueLabel = try c.decodeIfPresent(String.self, forKey: .currentValueLabel)
        style = try c.decodeIfPresent(Style.self, forKey: .style)
        color = try c.decodeIfPresent(WidgetColor.self, forKey: .color)
        common = try CommonProps(from: decoder)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode("Gauge", forKey: .type)
        try c.encode(value, forKey: .value)
        try c.encodeIfPresent(min, forKey: .min)
        try c.encodeIfPresent(max, forKey: .max)
        try c.encodeIfPresent(label, forKey: .label)
        try c.encodeIfPresent(currentValueLabel, forKey: .currentValueLabel)
        try c.encodeIfPresent(style, forKey: .style)
        try c.encodeIfPresent(color, forKey: .color)
        try common.encode(to: encoder)
    }
}

public struct ProgressNode: Equatable, Sendable, Codable {
    public var value: Double
    public var label: String?
    public var color: WidgetColor?
    public var common: CommonProps

    public init(value: Double, label: String? = nil, color: WidgetColor? = nil, common: CommonProps = .init()) {
        self.value = value; self.label = label; self.color = color; self.common = common
    }
    private enum Keys: String, CodingKey { case type, value, label, color }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        value = try c.decode(Double.self, forKey: .value)
        label = try c.decodeIfPresent(String.self, forKey: .label)
        color = try c.decodeIfPresent(WidgetColor.self, forKey: .color)
        common = try CommonProps(from: decoder)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode("Progress", forKey: .type)
        try c.encode(value, forKey: .value)
        try c.encodeIfPresent(label, forKey: .label)
        try c.encodeIfPresent(color, forKey: .color)
        try common.encode(to: encoder)
    }
}

public struct ChartPoint: Equatable, Sendable, Codable {
    public var x: String
    public var y: Double
    public init(x: String, y: Double) { self.x = x; self.y = y }
}

public struct ChartNode: Equatable, Sendable, Codable {
    public enum Kind: String, Codable, Sendable { case bar, line, area }

    public var chart: Kind
    public var data: [ChartPoint]
    public var color: WidgetColor?
    public var showAxis: Bool?
    public var common: CommonProps

    public init(chart: Kind, data: [ChartPoint], color: WidgetColor? = nil, showAxis: Bool? = nil, common: CommonProps = .init()) {
        self.chart = chart; self.data = data; self.color = color; self.showAxis = showAxis; self.common = common
    }
    private enum Keys: String, CodingKey { case type, chart, data, color, showAxis }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        chart = try c.decode(Kind.self, forKey: .chart)
        data = try c.decodeIfPresent([ChartPoint].self, forKey: .data) ?? []
        color = try c.decodeIfPresent(WidgetColor.self, forKey: .color)
        showAxis = try c.decodeIfPresent(Bool.self, forKey: .showAxis)
        common = try CommonProps(from: decoder)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode("Chart", forKey: .type)
        try c.encode(chart, forKey: .chart)
        try c.encode(data, forKey: .data)
        try c.encodeIfPresent(color, forKey: .color)
        try c.encodeIfPresent(showAxis, forKey: .showAxis)
        try common.encode(to: encoder)
    }
}

/// Rectangle, RoundedRectangle, Circle and Capsule share one struct; `shape` is the `type` discriminator.
public struct ShapeNode: Equatable, Sendable, Codable {
    public enum Shape: String, Codable, Sendable {
        case rectangle = "Rectangle", roundedRectangle = "RoundedRectangle", circle = "Circle", capsule = "Capsule"
    }

    public var shape: Shape
    public var fill: WidgetColor?
    /// Only for RoundedRectangle
    public var radius: Double?
    public var common: CommonProps

    public init(shape: Shape, fill: WidgetColor? = nil, radius: Double? = nil, common: CommonProps = .init()) {
        self.shape = shape; self.fill = fill; self.radius = radius; self.common = common
    }
    private enum Keys: String, CodingKey { case type, fill, radius }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        shape = try c.decode(Shape.self, forKey: .type)
        fill = try c.decodeIfPresent(WidgetColor.self, forKey: .fill)
        radius = try c.decodeIfPresent(Double.self, forKey: .radius)
        common = try CommonProps(from: decoder)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(shape, forKey: .type)
        try c.encodeIfPresent(fill, forKey: .fill)
        try c.encodeIfPresent(radius, forKey: .radius)
        try common.encode(to: encoder)
    }
}

extension Node {
    /// Children in tree order (empty for leaves).
    var childNodes: [Node] {
        switch self {
        case .vStack(let n): n.children
        case .hStack(let n): n.children
        case .scrollView(let n): n.children
        case .zStack(let n): n.children
        default: []
        }
    }

    /// The first `open` in tree order (a node before its children), skipping hidden nodes and their subtrees.
    /// systemSmall widgets only support one whole-widget tap, so this becomes `.widgetURL`.
    public var firstOpen: OpenAction? {
        guard let common, common.hidden != true else { return nil }
        if let open = common.open { return open }
        for child in childNodes {
            if let open = child.firstOpen { return open }
        }
        return nil
    }
}
