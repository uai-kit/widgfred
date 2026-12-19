import Foundation

/// How an app is drawn in the hub and in its Home Screen icon (S3, S8): its icon on its color, or else the first
/// letter of its name on a color derived from its id. Plain data (no SwiftUI) so the choices are unit-tested;
/// `AppIconView` draws it.
public struct AppIcon: Equatable, Sendable {
    public enum Glyph: Equatable, Sendable {
        /// An SF Symbol name (from the schema's icon set).
        case symbol(String)
        case letter(String)
    }

    public var glyph: Glyph
    /// Always opaque.
    public var background: RGBA
    /// White or black, whichever reads better on `background`.
    public var foreground: RGBA

    public init(id: String, name: String, app: AppIdentity?) {
        if let icon = app?.icon, let symbol = IconMap.sfSymbol(for: icon) {
            glyph = .symbol(symbol)
        } else {
            glyph = .letter(Self.letter(name: name))
        }
        let background = app?.color.flatMap(Self.resolve) ?? Self.derivedColor(for: id)
        self.background = background
        foreground = Self.foreground(on: background)
    }

    public init(definition: DefinitionSummary) {
        self.init(id: definition.id, name: definition.name, app: definition.app)
    }

    public init(info: AppInfo) {
        self.init(id: info.id, name: info.name, app: info.app)
    }

    // MARK: Letter

    /// The first letter or digit of the name; "W" (Widgfred) for a name without one.
    static func letter(name: String) -> String {
        name.first(where: { $0.isLetter || $0.isNumber }).map { String($0).uppercased() } ?? "W"
    }

    // MARK: Colors

    /// A hex or semantic color as an opaque RGB. primary, secondary and tertiary are the builder's light values
    /// (the schema's colors.ts: #000000, #8A8A8E, #C4C4C7). Colors that make no sense as an icon background (clear,
    /// unknown) are rejected, so the derived color is used instead.
    static func resolve(_ color: String) -> RGBA? {
        switch ColorLiteral(string: color) {
        case .rgba(let c): return RGBA(r: c.r, g: c.g, b: c.b)
        case .semantic(let s):
            switch s {
            case .primary: return RGBA(r: 0x00, g: 0x00, b: 0x00)
            case .secondary: return RGBA(r: 0x8A, g: 0x8A, b: 0x8E)
            case .tertiary: return RGBA(r: 0xC4, g: 0xC4, b: 0xC7)
            default: return s.iconRGBA
            }
        case .unknown: return nil
        }
    }

    /// The palette derived colors come from (system colors that carry a white glyph well).
    static let palette: [SemanticColor] = [.red, .orange, .green, .mint, .teal, .cyan, .blue, .indigo, .purple, .pink, .brown]

    static func derivedColor(for id: String) -> RGBA {
        palette[paletteIndex(for: id)].iconRGBA!
    }

    static func paletteIndex(for id: String) -> Int {
        Int(fnv1a(id) % UInt32(palette.count))
    }

    /// 32-bit FNV-1a: stable across runs and devices (Swift's `hashValue` is seeded per process).
    static func fnv1a(_ s: String) -> UInt32 {
        var hash: UInt32 = 2_166_136_261
        for byte in s.utf8 {
            hash ^= UInt32(byte)
            hash = hash &* 16_777_619
        }
        return hash
    }

    /// Perceived brightness (YIQ, 0…1) above 0.7 gets a black glyph (yellow, white), anything else white.
    static func foreground(on c: RGBA) -> RGBA {
        let brightness = (0.299 * Double(c.r) + 0.587 * Double(c.g) + 0.114 * Double(c.b)) / 255
        return brightness > 0.7 ? RGBA(r: 0, g: 0, b: 0) : RGBA(r: 255, g: 255, b: 255)
    }
}

extension SemanticColor {
    /// iOS system colors (light appearance) as fixed RGB, so an icon looks the same everywhere and in the PNG.
    /// nil for colors that aren't a color by themselves (primary, secondary, tertiary, clear).
    var iconRGBA: RGBA? {
        switch self {
        case .accent, .blue: RGBA(r: 0, g: 122, b: 255)
        case .red: RGBA(r: 255, g: 59, b: 48)
        case .orange: RGBA(r: 255, g: 149, b: 0)
        case .yellow: RGBA(r: 255, g: 204, b: 0)
        case .green: RGBA(r: 52, g: 199, b: 89)
        case .mint: RGBA(r: 0, g: 199, b: 190)
        case .teal: RGBA(r: 48, g: 176, b: 199)
        case .cyan: RGBA(r: 50, g: 173, b: 230)
        case .indigo: RGBA(r: 88, g: 86, b: 214)
        case .purple: RGBA(r: 175, g: 82, b: 222)
        case .pink: RGBA(r: 255, g: 45, b: 85)
        case .brown: RGBA(r: 162, g: 132, b: 94)
        case .gray: RGBA(r: 142, g: 142, b: 147)
        case .white: RGBA(r: 255, g: 255, b: 255)
        case .black: RGBA(r: 0, g: 0, b: 0)
        case .primary, .secondary, .tertiary, .clear: nil
        }
    }
}
