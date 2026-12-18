import Foundation

/// `check: { list, item, done }` on any node (CheckAction in types.ts): "Check today" for one item of a built-in list.
/// `done` is today's state, filled by the resolver; the device sends the opposite (`!done`) when the node is tapped.
public struct CheckAction: Equatable, Hashable, Sendable, Codable {
    public var list: String
    public var item: String
    public var done: Bool

    public init(list: String, item: String, done: Bool = false) {
        self.list = list; self.item = item; self.done = done
    }

    private enum Keys: String, CodingKey { case list, item, done }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        list = try c.decode(String.self, forKey: .list)
        item = try c.decode(String.self, forKey: .item)
        done = try c.decodeIfPresent(Bool.self, forKey: .done) ?? false
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(list, forKey: .list)
        try c.encode(item, forKey: .item)
        try c.encode(done, forKey: .done)
    }
}

/// Response of `POST /v1/device/checks`: the stored state and the user's day (`YYYY-MM-DD`).
public struct CheckResult: Equatable, Sendable, Codable {
    public var done: Bool
    public var day: String

    public init(done: Bool, day: String) { self.done = done; self.day = day }
}

/// One Heatmap value: a boolean, or a number where non-zero means done. Anything else counts as not done.
private struct Truthy: Decodable {
    let value: Bool
    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let b = try? c.decode(Bool.self) {
            value = b
        } else if let n = try? c.decode(Double.self) {
            value = n != 0
        } else {
            value = false
        }
    }
}

/// `{ type: "Heatmap", values, rows?, color?, emptyColor?, shape?, spacing? }`. Cells fill column by column, oldest first.
public struct HeatmapNode: Equatable, Sendable, Codable {
    public enum Shape: String, Codable, Sendable { case circle, square }

    public static let defaultRows = 7

    /// true = done. Numbers and booleans are normalized at decode time (truthy = done).
    public var values: [Bool]
    public var rows: Int?
    public var color: WidgetColor?
    public var emptyColor: WidgetColor?
    public var shape: Shape?
    public var spacing: Double?
    public var common: CommonProps

    public init(
        values: [Bool], rows: Int? = nil, color: WidgetColor? = nil, emptyColor: WidgetColor? = nil,
        shape: Shape? = nil, spacing: Double? = nil, common: CommonProps = .init()
    ) {
        self.values = values; self.rows = rows; self.color = color; self.emptyColor = emptyColor
        self.shape = shape; self.spacing = spacing; self.common = common
    }

    public var effectiveRows: Int { Swift.max(rows ?? Self.defaultRows, 1) }
    public var effectiveShape: Shape { shape ?? .square }

    private enum Keys: String, CodingKey { case type, values, rows, color, emptyColor, shape, spacing }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        values = (try c.decodeIfPresent([Truthy].self, forKey: .values) ?? []).map(\.value)
        rows = try c.decodeFlexibleInt(forKey: .rows)
        color = try c.decodeIfPresent(WidgetColor.self, forKey: .color)
        emptyColor = try c.decodeIfPresent(WidgetColor.self, forKey: .emptyColor)
        shape = try? c.decodeIfPresent(Shape.self, forKey: .shape)
        spacing = try c.decodeIfPresent(Double.self, forKey: .spacing)
        common = try CommonProps(from: decoder)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode("Heatmap", forKey: .type)
        try c.encode(values, forKey: .values)
        try c.encodeIfPresent(rows, forKey: .rows)
        try c.encodeIfPresent(color, forKey: .color)
        try c.encodeIfPresent(emptyColor, forKey: .emptyColor)
        try c.encodeIfPresent(shape, forKey: .shape)
        try c.encodeIfPresent(spacing, forKey: .spacing)
        try common.encode(to: encoder)
    }
}
