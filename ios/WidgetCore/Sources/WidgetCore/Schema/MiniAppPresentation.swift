/// How the app shows a widget's screens (a "mini app").
/// - Opened from a widget: the mini app is the whole app, with no close button. You leave it like any app
///   (Home gesture); leaving ends it, so opening Widgfred from its icon shows the host (Widgets, Diagnostics),
///   and the next widget tap opens the mini app again.
/// - Opened from the gallery: a closable sheet over the host (the testing view).
///
/// Launch gate: on a cold launch and when coming back from the background the app is "launching" and shows neither
/// the host nor a mini app, because a widget link arrives around the time the app becomes active. A link ends the
/// launch in the mini app; otherwise the app calls `launchSettled` shortly after `becameActive` and shows the host.
/// While in the background the screen stays as it was (the app switcher's snapshot), and a link that arrives before
/// `leftBackground` is kept.
public struct MiniAppPresentation<Route: Equatable>: Equatable {
    public private(set) var miniApp: Route?
    public private(set) var sheet: Route?
    public private(set) var isLaunching = true
    private var launch: UInt = 0
    /// Set on entering the background; the next `leftBackground` starts a new launch unless a link came first.
    private var resetOnReturn = false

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
        resetOnReturn = false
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
    /// make the scene inactive, so they keep the mini app. Nothing changes on screen yet.
    public mutating func enteredBackground() {
        launch &+= 1
        resetOnReturn = true
    }

    /// Coming back from the background: ends the mini app and starts a new launch, unless a widget link already
    /// arrived (then that mini app stays).
    public mutating func leftBackground() {
        guard resetOnReturn else { return }
        resetOnReturn = false
        miniApp = nil
        isLaunching = true
    }

    /// The way out when a mini app's screen can't load: shows the host.
    public mutating func endMiniApp() {
        miniApp = nil
    }
}
