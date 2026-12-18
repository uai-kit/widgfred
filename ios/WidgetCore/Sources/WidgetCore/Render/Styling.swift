import SwiftUI

// Maps schema values to SwiftUI values. Everything here is allocation-light and view-free.

extension EnvironmentValues {
    /// True when rendering inside a widget extension. Gates `.widgetAccentable()`.
    @Entry public var isWidgetRendering: Bool = false
}

extension ColorLiteral {
    func color(_ scheme: ColorScheme) -> Color {
        switch self {
        case .rgba(let c):
            return Color(.sRGB, red: Double(c.r) / 255, green: Double(c.g) / 255, blue: Double(c.b) / 255, opacity: Double(c.a) / 255)
        case .semantic(let s):
            return s.color
        case .unknown:
            return .primary
        }
    }
}

extension SemanticColor {
    var color: Color {
        switch self {
        case .primary: .primary
        case .secondary: .secondary
        case .tertiary: Self.tertiaryLabel
        case .accent: .accentColor
        case .white: .white
        case .black: .black
        case .clear: .clear
        case .red: .red
        case .orange: .orange
        case .yellow: .yellow
        case .green: .green
        case .mint: .mint
        case .teal: .teal
        case .cyan: .cyan
        case .blue: .blue
        case .indigo: .indigo
        case .purple: .purple
        case .pink: .pink
        case .brown: .brown
        case .gray: .gray
        }
    }

    private static var tertiaryLabel: Color {
        #if canImport(UIKit)
        Color(UIColor.tertiaryLabel)
        #elseif canImport(AppKit)
        Color(NSColor.tertiaryLabelColor)
        #else
        Color.secondary.opacity(0.6)
        #endif
    }
}

extension WidgetColor {
    /// A flat color (gradients degrade to their first stop). For tints, which need a `Color`.
    func solid(_ scheme: ColorScheme) -> Color {
        switch self {
        case .literal(let l): l.color(scheme)
        case .adaptive(let light, let dark): (scheme == .dark ? dark : light).color(scheme)
        case .linearGradient(let colors, _): (colors.first ?? .unknown("")).color(scheme)
        }
    }

    /// Any color as a `ShapeStyle`, including gradients.
    func style(_ scheme: ColorScheme) -> AnyShapeStyle {
        switch self {
        case .linearGradient(let colors, let angle):
            let (start, end) = Self.gradientPoints(angle: angle ?? 180)
            return AnyShapeStyle(LinearGradient(colors: colors.map { $0.color(scheme) }, startPoint: start, endPoint: end))
        default:
            return AnyShapeStyle(solid(scheme))
        }
    }

    /// CSS angle (0 = to top, 90 = to right, 180 = to bottom) → unit-square start/end points.
    static func gradientPoints(angle: Double) -> (UnitPoint, UnitPoint) {
        let r = angle * .pi / 180
        let dx = sin(r), dy = -cos(r)
        return (UnitPoint(x: 0.5 - dx / 2, y: 0.5 - dy / 2), UnitPoint(x: 0.5 + dx / 2, y: 0.5 + dy / 2))
    }
}

/// A color or gradient as a fill view (backgrounds).
struct ColorFill: View {
    let color: WidgetColor
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        Rectangle().fill(color.style(scheme))
    }
}

extension WidgetAlignment {
    var swiftUI: Alignment {
        switch self {
        case .center: .center
        case .leading: .leading
        case .trailing: .trailing
        case .top: .top
        case .bottom: .bottom
        case .topLeading: .topLeading
        case .topTrailing: .topTrailing
        case .bottomLeading: .bottomLeading
        case .bottomTrailing: .bottomTrailing
        }
    }
}

extension HAlign {
    var horizontal: HorizontalAlignment {
        switch self {
        case .leading: .leading
        case .center: .center
        case .trailing: .trailing
        }
    }
    var frameAlignment: Alignment {
        switch self {
        case .leading: .leading
        case .center: .center
        case .trailing: .trailing
        }
    }
    var textAlignment: TextAlignment {
        switch self {
        case .leading: .leading
        case .center: .center
        case .trailing: .trailing
        }
    }
}

extension VAlign {
    var vertical: VerticalAlignment {
        switch self {
        case .top: .top
        case .center: .center
        case .bottom: .bottom
        }
    }
}

extension FontWeight {
    var swiftUI: Font.Weight {
        switch self {
        case .ultraLight: .ultraLight
        case .thin: .thin
        case .light: .light
        case .regular: .regular
        case .medium: .medium
        case .semibold: .semibold
        case .bold: .bold
        case .heavy: .heavy
        case .black: .black
        }
    }
}

extension FontDesign {
    var swiftUI: Font.Design {
        switch self {
        case .default: .default
        case .rounded: .rounded
        case .monospaced: .monospaced
        case .serif: .serif
        }
    }
}

extension TextStyle {
    var swiftUI: Font.TextStyle {
        switch self {
        case .caption2: .caption2
        case .caption: .caption
        case .footnote: .footnote
        case .subheadline: .subheadline
        case .callout: .callout
        case .body: .body
        case .headline: .headline
        case .title3: .title3
        case .title2: .title2
        case .title: .title
        case .largeTitle: .largeTitle
        }
    }
}

extension DateStyle {
    var swiftUI: Text.DateStyle {
        switch self {
        case .timer: .timer
        case .relative: .relative
        case .time: .time
        case .date: .date
        case .offset: .offset
        }
    }
}

extension Padding {
    var insets: EdgeInsets {
        switch self {
        case .all(let n):
            return EdgeInsets(top: n, leading: n, bottom: n, trailing: n)
        case .edges(let e):
            let r = e.resolved
            return EdgeInsets(top: r.top, leading: r.leading, bottom: r.bottom, trailing: r.trailing)
        }
    }
}

extension FrameLimit {
    var cgFloat: CGFloat {
        switch self {
        case .points(let n): n
        case .infinity: .infinity
        }
    }
}
