/// How the app shows a widget's screens (a "mini app").
/// - Opened from a widget: the mini app is the whole app, with no close button. You leave it like any app
///   (Home gesture); leaving ends it, so opening Widgfred from its icon shows the host (Widgets, Diagnostics),
///   and the next widget tap opens the mini app again.
/// - Opened from the gallery: a closable sheet over the host (the testing view).
///
/// Launch gate: on a cold launch and after going to the background the app is "launching" and shows neither the
/// host nor a mini app, because a widget link arrives just after the app becomes active. A link ends the launch
/// in the mini app; otherwise the app calls `launchSettled` shortly after `becameActive` and shows the host.
public struct MiniAppPresentation<Route: Equatable>: Equatable {
    public private(set) var miniApp: Route?
    public private(set) var sheet: Route?
    public private(set) var isLaunching = true
    private var launch: UInt = 0

    public init() {}

    /// The scene became active. Returns the launch to settle later (the current one when not launching).
    public mutating func becameActive() -> UInt {
        launch
    }

    /// No link arrived for `launch`: show the host. Ignored for an earlier launch or once settled.
    public mutating func launchSettled(_ launch: UInt) {
        guard launch == self.launch else { return }
        isLaunching = false
    }

    public mutating func openFromWidget(_ route: Route) {
        isLaunching = false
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

    /// Leaving the app (`scenePhase == .background`; a brief switch counts too). Control Center and system alerts only
    /// make the scene inactive, so they keep the mini app.
    public mutating func enteredBackground() {
        miniApp = nil
        isLaunching = true
        launch &+= 1
    }

    /// The way out when a mini app's screen can't load: shows the host.
    public mutating func endMiniApp() {
        miniApp = nil
    }
}
