import SwiftUI
import WidgetKit

/// Applies the common props in a fixed order, matching the web preview:
/// padding → frame → background → cornerRadius (clipShape) → opacity → privacySensitive → widgetAccentable.
struct CommonModifier: ViewModifier {
    let props: CommonProps
    @Environment(\.isWidgetRendering) private var isWidget

    func body(content: Content) -> some View {
        content
            .schemaPadding(props.padding)
            .schemaFrame(props.frame)
            .schemaBackground(props.background)
            .schemaClip(cornerRadius: props.cornerRadius)
            .opacity(props.opacity ?? 1)
            .privacySensitive(props.privacy ?? false)
            .schemaAccentable(props.accentable ?? false, inWidget: isWidget)
    }
}

extension View {
    @ViewBuilder
    fileprivate func schemaPadding(_ padding: Padding?) -> some View {
        if let padding { self.padding(padding.insets) } else { self }
    }

    @ViewBuilder
    fileprivate func schemaFrame(_ frame: Frame?) -> some View {
        if let frame {
            let alignment = frame.alignment?.swiftUI ?? .center
            let hasFixed = frame.width != nil || frame.height != nil
            let hasFlex = frame.minWidth != nil || frame.maxWidth != nil || frame.minHeight != nil || frame.maxHeight != nil
            self
                .fixedFrame(frame, alignment: alignment, enabled: hasFixed)
                .flexFrame(frame, alignment: alignment, enabled: hasFlex)
        } else {
            self
        }
    }

    @ViewBuilder
    private func fixedFrame(_ f: Frame, alignment: Alignment, enabled: Bool) -> some View {
        if enabled {
            frame(width: f.width.map { CGFloat($0) }, height: f.height.map { CGFloat($0) }, alignment: alignment)
        } else {
            self
        }
    }

    @ViewBuilder
    private func flexFrame(_ f: Frame, alignment: Alignment, enabled: Bool) -> some View {
        if enabled {
            frame(
                minWidth: f.minWidth.map { CGFloat($0) }, maxWidth: f.maxWidth?.cgFloat,
                minHeight: f.minHeight.map { CGFloat($0) }, maxHeight: f.maxHeight?.cgFloat,
                alignment: alignment
            )
        } else {
            self
        }
    }

    @ViewBuilder
    fileprivate func schemaBackground(_ color: WidgetColor?) -> some View {
        if let color { background { ColorFill(color: color) } } else { self }
    }

    @ViewBuilder
    fileprivate func schemaClip(cornerRadius: Double?) -> some View {
        if let cornerRadius {
            clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
        } else {
            self
        }
    }

    /// `.widgetAccentable()` only means something inside a widget; elsewhere it's skipped.
    @ViewBuilder
    fileprivate func schemaAccentable(_ accentable: Bool, inWidget: Bool) -> some View {
        if inWidget && accentable {
            widgetAccentable(true)
        } else {
            self
        }
    }
}

extension View {
    /// Applies `.foregroundStyle` only when a color is present, so unset text keeps the inherited style.
    @ViewBuilder
    func schemaForeground(_ color: WidgetColor?, _ scheme: ColorScheme) -> some View {
        if let color { foregroundStyle(color.style(scheme)) } else { self }
    }
}
