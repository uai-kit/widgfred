import Foundation

// Mirrors `Color` in packages/schema/src/types.ts.
// Named `WidgetColor` (not `Color`) so it never collides with `SwiftUI.Color` in client targets.

public enum SemanticColor: String, Codable, CaseIterable, Sendable {
    case primary, secondary, tertiary, accent
    case white, black, clear
    case red, orange, yellow, green, mint, teal, cyan
    case blue, indigo, purple, pink, brown, gray
}

/// 8-bit RGBA parsed from "#RRGGBB" or "#RRGGBBAA".
public struct RGBA: Equatable, Sendable {
    public var r: UInt8
    public var g: UInt8
    public var b: UInt8
    public var a: UInt8

    public init(r: UInt8, g: UInt8, b: UInt8, a: UInt8 = 255) {
        self.r = r; self.g = g; self.b = b; self.a = a
    }

    public init?(hex: String) {
        guard hex.hasPrefix("#") else { return nil }
        let digits = hex.dropFirst()
        guard digits.count == 6 || digits.count == 8, let value = UInt64(digits, radix: 16) else { return nil }
        if digits.count == 6 {
            self.init(r: UInt8((value >> 16) & 0xFF), g: UInt8((value >> 8) & 0xFF), b: UInt8(value & 0xFF))
        } else {
            self.init(
                r: UInt8((value >> 24) & 0xFF), g: UInt8((value >> 16) & 0xFF),
                b: UInt8((value >> 8) & 0xFF), a: UInt8(value & 0xFF)
            )
        }
    }

    public var hexString: String {
        let rgb = String(format: "#%02X%02X%02X", r, g, b)
        return a == 255 ? rgb : rgb + String(format: "%02X", a)
    }
}

/// A single color: hex, or a semantic name. Unknown strings are kept (rendered as primary) so a newer
/// server can't break decoding of the whole snapshot.
public enum ColorLiteral: Equatable, Sendable, Codable {
    case rgba(RGBA)
    case semantic(SemanticColor)
    case unknown(String)

    public init(from decoder: Decoder) throws {
        self.init(string: try decoder.singleValueContainer().decode(String.self))
    }

    public init(string s: String) {
        if let rgba = RGBA(hex: s) {
            self = .rgba(rgba)
        } else if let semantic = SemanticColor(rawValue: s) {
            self = .semantic(semantic)
        } else {
            self = .unknown(s)
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .rgba(let v): try c.encode(v.hexString)
        case .semantic(let v): try c.encode(v.rawValue)
        case .unknown(let s): try c.encode(s)
        }
    }
}

public enum WidgetColor: Equatable, Sendable, Codable {
    case literal(ColorLiteral)
    case adaptive(light: ColorLiteral, dark: ColorLiteral)
    /// CSS-style angle in degrees (180 = top to bottom, the default).
    case linearGradient(colors: [ColorLiteral], angle: Double?)

    /// Container background used when a snapshot has none.
    public static let defaultBackground = WidgetColor.adaptive(
        light: .rgba(RGBA(r: 0xFF, g: 0xFF, b: 0xFF)),
        dark: .rgba(RGBA(r: 0x1C, g: 0x1C, b: 0x1E))
    )

    private enum Keys: String, CodingKey { case light, dark, gradient, colors, angle }

    public init(from decoder: Decoder) throws {
        if let s = try? decoder.singleValueContainer().decode(String.self) {
            self = .literal(ColorLiteral(string: s))
            return
        }
        let c = try decoder.container(keyedBy: Keys.self)
        if c.contains(.gradient) {
            // Only "linear" exists in schemaVersion 1; anything else degrades to its first color.
            let colors = try c.decode([ColorLiteral].self, forKey: .colors)
            let angle = try c.decodeIfPresent(Double.self, forKey: .angle)
            self = .linearGradient(colors: colors, angle: angle)
        } else {
            self = .adaptive(
                light: try c.decode(ColorLiteral.self, forKey: .light),
                dark: try c.decode(ColorLiteral.self, forKey: .dark)
            )
        }
    }

    public func encode(to encoder: Encoder) throws {
        switch self {
        case .literal(let l):
            try l.encode(to: encoder)
        case .adaptive(let light, let dark):
            var c = encoder.container(keyedBy: Keys.self)
            try c.encode(light, forKey: .light)
            try c.encode(dark, forKey: .dark)
        case .linearGradient(let colors, let angle):
            var c = encoder.container(keyedBy: Keys.self)
            try c.encode("linear", forKey: .gradient)
            try c.encode(colors, forKey: .colors)
            try c.encodeIfPresent(angle, forKey: .angle)
        }
    }
}
