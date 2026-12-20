import Foundation

// Mirrors the layout-related types in packages/schema/src/types.ts.

public enum Family: String, Codable, CaseIterable, Sendable {
    case systemSmall, systemMedium, systemLarge
    /// Lock Screen families (the schema's accessory families).
    case accessoryCircular, accessoryRectangular, accessoryInline

    /// Point size on the 6.1" reference device (iPhone 15/16); see packages/schema/src/families.ts.
    public var referenceSize: (width: Double, height: Double) {
        switch self {
        case .systemSmall: (158, 158)
        case .systemMedium: (338, 158)
        case .systemLarge: (338, 354)
        case .accessoryCircular: (72, 72)
        case .accessoryRectangular: (160, 72)
        case .accessoryInline: (234, 26)
        }
    }

    /// A Lock Screen family.
    public var isAccessory: Bool {
        switch self {
        case .accessoryCircular, .accessoryRectangular, .accessoryInline: true
        case .systemSmall, .systemMedium, .systemLarge: false
        }
    }

    /// Families that only support one whole-widget tap (`.widgetURL` from the first `open`): systemSmall and the Lock Screen ones.
    public var usesWholeWidgetTap: Bool { self == .systemSmall || isAccessory }

    /// The content margin and outline of the family (families.ts `familyFrame`).
    public var frame: FamilyFrame {
        switch self {
        case .accessoryCircular: FamilyFrame(margin: 0, shape: .circle)
        case .accessoryRectangular: FamilyFrame(margin: 0, shape: .roundedRectangle(cornerRadius: accessoryRectangleRadius))
        case .accessoryInline: FamilyFrame(margin: 0, shape: .none)
        case .systemSmall, .systemMedium, .systemLarge:
            FamilyFrame(margin: widgetContentMargin, shape: .roundedRectangle(cornerRadius: widgetCornerRadius))
        }
    }
}

public enum FamilyShape: Equatable, Sendable {
    case circle
    case roundedRectangle(cornerRadius: Double)
    case none
}

/// The container a family draws in: its content margin and outline (families.ts `FamilyFrame`).
public struct FamilyFrame: Equatable, Sendable {
    public var margin: Double
    public var shape: FamilyShape

    public init(margin: Double, shape: FamilyShape) {
        self.margin = margin; self.shape = shape
    }
}

extension Family {
    /// Platform-neutral WidgetKit mapping, by the name of the `WidgetFamily` case. Nil for families widgfred doesn't offer.
    public init?(widgetFamilyName name: String) {
        switch name {
        case "systemSmall": self = .systemSmall
        case "systemMedium": self = .systemMedium
        case "systemLarge": self = .systemLarge
        case "accessoryCircular": self = .accessoryCircular
        case "accessoryRectangular": self = .accessoryRectangular
        case "accessoryInline": self = .accessoryInline
        default: return nil
        }
    }
}

/// Default content margin WidgetKit applies when not fullBleed (families.ts WIDGET_CONTENT_MARGIN).
public let widgetContentMargin: Double = 16
public let widgetCornerRadius: Double = 22
/// Corner radius of the Lock Screen rectangle (families.ts ACCESSORY_RECTANGLE_RADIUS).
public let accessoryRectangleRadius: Double = 12
public let maxSupportedSchemaVersion = 1

public enum WidgetAlignment: String, Codable, Sendable {
    case center, leading, trailing, top, bottom
    case topLeading, topTrailing, bottomLeading, bottomTrailing
}
public enum HAlign: String, Codable, Sendable { case leading, center, trailing }
public enum VAlign: String, Codable, Sendable { case top, center, bottom }

public enum TextStyle: String, Codable, Sendable {
    case caption2, caption, footnote, subheadline, callout, body
    case headline, title3, title2, title, largeTitle
}
public enum FontWeight: String, Codable, Sendable {
    case ultraLight, thin, light, regular, medium, semibold, bold, heavy, black
}
public enum FontDesign: String, Codable, Sendable { case `default`, rounded, monospaced, serif }
public enum DateStyle: String, Codable, Sendable { case timer, relative, time, date, offset }

/// `font`: a text style name or a point size.
public enum FontSpec: Equatable, Sendable, Codable {
    case style(TextStyle)
    case size(Double)

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let n = try? c.decode(Double.self) {
            self = .size(n)
        } else {
            self = .style(try c.decode(TextStyle.self))
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .style(let s): try c.encode(s)
        case .size(let n): try c.encode(n)
        }
    }
}

/// `padding`: a number (all edges) or per-edge values.
public enum Padding: Equatable, Sendable, Codable {
    case all(Double)
    case edges(PaddingEdges)

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let n = try? c.decode(Double.self) {
            self = .all(n)
        } else {
            self = .edges(try c.decode(PaddingEdges.self))
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .all(let n): try c.encode(n)
        case .edges(let e): try c.encode(e)
        }
    }
}

public struct PaddingEdges: Equatable, Sendable, Codable {
    public var top: Double?
    public var bottom: Double?
    public var leading: Double?
    public var trailing: Double?
    public var horizontal: Double?
    public var vertical: Double?

    public init(
        top: Double? = nil, bottom: Double? = nil, leading: Double? = nil, trailing: Double? = nil,
        horizontal: Double? = nil, vertical: Double? = nil
    ) {
        self.top = top; self.bottom = bottom; self.leading = leading; self.trailing = trailing
        self.horizontal = horizontal; self.vertical = vertical
    }

    /// Specific edges win over horizontal/vertical.
    public var resolved: (top: Double, leading: Double, bottom: Double, trailing: Double) {
        (
            top ?? vertical ?? 0, leading ?? horizontal ?? 0,
            bottom ?? vertical ?? 0, trailing ?? horizontal ?? 0
        )
    }
}

/// `maxWidth` / `maxHeight`: a number or "infinity".
public enum FrameLimit: Equatable, Sendable, Codable {
    case points(Double)
    case infinity

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let n = try? c.decode(Double.self) {
            self = .points(n)
        } else {
            let s = try c.decode(String.self)
            guard s == "infinity" else {
                throw DecodingError.dataCorruptedError(in: c, debugDescription: "expected a number or \"infinity\", got \(s)")
            }
            self = .infinity
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .points(let n): try c.encode(n)
        case .infinity: try c.encode("infinity")
        }
    }
}

public struct Frame: Equatable, Sendable, Codable {
    public var width: Double?
    public var height: Double?
    public var minWidth: Double?
    public var maxWidth: FrameLimit?
    public var minHeight: Double?
    public var maxHeight: FrameLimit?
    public var alignment: WidgetAlignment?

    public init(
        width: Double? = nil, height: Double? = nil, minWidth: Double? = nil, maxWidth: FrameLimit? = nil,
        minHeight: Double? = nil, maxHeight: FrameLimit? = nil, alignment: WidgetAlignment? = nil
    ) {
        self.width = width; self.height = height; self.minWidth = minWidth; self.maxWidth = maxWidth
        self.minHeight = minHeight; self.maxHeight = maxHeight; self.alignment = alignment
    }
}

/// Props every node accepts (CommonProps in types.ts).
public struct CommonProps: Equatable, Sendable, Codable {
    /// Tap target: opens a full screen in the app (see OpenLink).
    public var open: OpenAction?
    /// "Check today" button on a built-in list item (see CheckStrategy). Never together with `open`.
    public var check: CheckAction?
    /// "Change a value" button on a built-in store item (see ChangeStrategy). Never together with `open` or `check`.
    /// A change this build can't read (an unknown op) is dropped, so the node still renders as its content.
    public var change: ChangeAction?
    public var padding: Padding?
    public var background: WidgetColor?
    public var frame: Frame?
    public var cornerRadius: Double?
    public var opacity: Double?
    public var hidden: Bool?
    /// Maps to .privacySensitive()
    public var privacy: Bool?
    /// Maps to .widgetAccentable()
    public var accentable: Bool?

    public init(
        open: OpenAction? = nil, check: CheckAction? = nil, change: ChangeAction? = nil,
        padding: Padding? = nil, background: WidgetColor? = nil, frame: Frame? = nil,
        cornerRadius: Double? = nil, opacity: Double? = nil, hidden: Bool? = nil,
        privacy: Bool? = nil, accentable: Bool? = nil
    ) {
        self.open = open; self.check = check; self.change = change
        self.padding = padding; self.background = background; self.frame = frame
        self.cornerRadius = cornerRadius; self.opacity = opacity; self.hidden = hidden
        self.privacy = privacy; self.accentable = accentable
    }

    private enum CodingKeys: String, CodingKey {
        case open, check, change, padding, background, frame, cornerRadius, opacity, hidden, privacy, accentable
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        open = try c.decodeIfPresent(OpenAction.self, forKey: .open)
        check = try c.decodeIfPresent(CheckAction.self, forKey: .check)
        change = (try? c.decodeIfPresent(ChangeAction.self, forKey: .change)) ?? nil
        padding = try c.decodeIfPresent(Padding.self, forKey: .padding)
        background = try c.decodeIfPresent(WidgetColor.self, forKey: .background)
        frame = try c.decodeIfPresent(Frame.self, forKey: .frame)
        cornerRadius = try c.decodeIfPresent(Double.self, forKey: .cornerRadius)
        opacity = try c.decodeIfPresent(Double.self, forKey: .opacity)
        hidden = try c.decodeIfPresent(Bool.self, forKey: .hidden)
        privacy = try c.decodeIfPresent(Bool.self, forKey: .privacy)
        accentable = try c.decodeIfPresent(Bool.self, forKey: .accentable)
    }
}

extension KeyedDecodingContainer {
    /// Decodes an integer that JSON may spell as `2` or `2.0`.
    func decodeFlexibleInt(forKey key: Key) throws -> Int? {
        if let i = try? decodeIfPresent(Int.self, forKey: key) { return i }
        if let d = try decodeIfPresent(Double.self, forKey: key) { return Int(d) }
        return nil
    }
}
