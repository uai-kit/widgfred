/// How the app shows a widget's screens (a "mini app").
/// - Opened from a widget: the mini app is the whole app, with no close button. You leave it like any app
///   (Home gesture); leaving ends it, so opening Widgfred from its icon shows the host (Widgets, Diagnostics),
///   and the next widget tap opens the mini app again.
/// - Opened from the gallery: a closable sheet over the host (the testing view).
public struct MiniAppPresentation<Route: Equatable>: Equatable {
    public private(set) var miniApp: Route?
    public private(set) var sheet: Route?

    public init() {}

    public mutating func openFromWidget(_ route: Route) {
        sheet = nil
        miniApp = route
    }

    public mutating func openFromGallery(_ route: Route) {
        // The gallery isn't visible while a mini app owns the screen.
        guard miniApp == nil else { return }
        sheet = route
    }

    public mutating func closeSheet() {
        sheet = nil
    }

    public mutating func enteredBackground() {
        miniApp = nil
    }
}
