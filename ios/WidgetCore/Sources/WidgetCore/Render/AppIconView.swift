import SwiftUI
import ImageIO

extension RGBA {
    var swiftUIColor: Color {
        Color(.sRGB, red: Double(r) / 255, green: Double(g) / 255, blue: Double(b) / 255, opacity: Double(a) / 255)
    }
}

/// An app's icon (S3): glyph on its color. `rounded: false` fills the whole square (the Home Screen PNG: iOS applies
/// its own corner mask).
public struct AppIconView: View {
    let icon: AppIcon
    let size: CGFloat
    let rounded: Bool

    public init(icon: AppIcon, size: CGFloat, rounded: Bool = true) {
        self.icon = icon; self.size = size; self.rounded = rounded
    }

    public var body: some View {
        ZStack {
            icon.background.swiftUIColor
            glyph
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: rounded ? size * 0.2237 : 0, style: .continuous))
        .accessibilityHidden(true)
    }

    @ViewBuilder
    private var glyph: some View {
        switch icon.glyph {
        case .symbol(let name):
            Image(systemName: name)
                .font(.system(size: size * 0.5, weight: .semibold))
                .foregroundStyle(icon.foreground.swiftUIColor)
        case .letter(let letter):
            Text(letter)
                .font(.system(size: size * 0.5, weight: .bold, design: .rounded))
                .foregroundStyle(icon.foreground.swiftUIColor)
        }
    }
}

/// The 1024×1024 PNG of an app icon (S8: "Save icon" shares it; no Photos permission needed).
public enum AppIconRenderer {
    public static let pixelSize = 1024

    @MainActor
    public static func cgImage(icon: AppIcon) -> CGImage? {
        let side = CGFloat(pixelSize)
        let renderer = ImageRenderer(content: AppIconView(icon: icon, size: side, rounded: false))
        renderer.scale = 1
        return renderer.cgImage
    }

    @MainActor
    public static func pngData(icon: AppIcon) -> Data? {
        guard let image = cgImage(icon: icon) else { return nil }
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data, "public.png" as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else { return nil }
        return data as Data
    }

    /// Writes the PNG to the temporary directory as `<name>-icon.png` (a file URL is what `ShareLink` shares).
    @MainActor
    public static func writePNG(icon: AppIcon, name: String) -> URL? {
        guard let data = pngData(icon: icon) else { return nil }
        let safe = String(name.map { $0.isLetter || $0.isNumber ? $0 : "-" })
        let stem = safe.isEmpty ? "icon" : safe
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(stem)-icon.png")
        do {
            try data.write(to: url, options: .atomic)
            return url
        } catch {
            return nil
        }
    }
}
