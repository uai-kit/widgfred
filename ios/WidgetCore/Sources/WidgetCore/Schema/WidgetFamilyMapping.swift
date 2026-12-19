#if os(iOS)
import WidgetKit

extension Family {
    /// WidgetKit to `Family`; the tested mapping is `init?(widgetFamilyName:)`.
    public init?(widgetFamily: WidgetFamily) { self.init(widgetFamilyName: widgetFamily.caseName) }
}

extension WidgetFamily {
    /// The case name, spelled out: `String(describing:)` of a WidgetKit enum isn't guaranteed to be it.
    var caseName: String {
        switch self {
        case .systemSmall: "systemSmall"
        case .systemMedium: "systemMedium"
        case .systemLarge: "systemLarge"
        case .systemExtraLarge: "systemExtraLarge"
        case .accessoryCircular: "accessoryCircular"
        case .accessoryRectangular: "accessoryRectangular"
        case .accessoryInline: "accessoryInline"
        default: ""
        }
    }
}
#endif
