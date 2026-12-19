import SwiftUI
import UIKit
import WidgetCore
import WidgetKit

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        if AppModel.shared.isPaired { application.registerForRemoteNotifications() }
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Task { await AppModel.shared.apnsTokenReceived(deviceToken) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        AppModel.shared.apnsRegistrationFailed(error)
    }

    /// Silent push (`content-available: 1`): the fallback path when widget push (iOS 26) isn't available.
    func application(
        _ application: UIApplication,
        didReceiveRemoteNotification userInfo: [AnyHashable: Any]
    ) async -> UIBackgroundFetchResult {
        SharedState.shared.lastSilentPush = Date()
        WidgetCenter.shared.reloadAllTimelines()
        return .newData
    }
}

@main
struct WidgfredApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var model = AppModel.shared
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .onOpenURL { model.handle(url: $0) }
                .onChange(of: scenePhase, initial: true) { old, phase in
                    // Back from the background: a new launch (hub on the icon, mini app on a widget link).
                    if old == .background && phase != .background { model.presentation.leftBackground() }
                    switch phase {
                    case .active:
                        model.syncWithStore()
                        // Taps saved on this phone while offline go out now (plan S5).
                        Task {
                            let report = await TapSender.shared.flush()
                            if report.revoked {
                                model.handleRevoked()
                            } else if report.sent + report.dropped + report.expired > 0 {
                                WidgetCenter.shared.reloadAllTimelines()
                            }
                        }
                        // A widget link arrives right after this; without one, show the hub shortly after.
                        let launch = model.presentation.becameActive()
                        Task {
                            try? await Task.sleep(for: .milliseconds(400))
                            model.presentation.launchSettled(launch)
                        }
                    case .background:
                        // The screen stays for the app switcher; coming back ends the mini app (see leftBackground).
                        model.presentation.enteredBackground()
                    default:
                        break
                    }
                }
        }
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        Group {
            if !model.isPaired {
                PairView()
            } else if model.presentation.isLaunching {
                // Neither the hub nor a mini app until we know which one this launch is for (no hub flash).
                Color(uiColor: .systemBackground).ignoresSafeArea()
                    .accessibilityElement()
                    .accessibilityLabel("Opening")
            } else if let route = model.presentation.miniApp {
                // Opened from a widget: the mini app is the app, with no close button.
                MiniAppView(root: route, closable: false, exit: { model.presentation.endMiniApp() })
                    .id(route.id)
            } else {
                MainTabView()
            }
        }
        .fullScreenCover(item: Binding(
            get: { model.presentation.sheet },
            set: { if $0 == nil { model.presentation.closeSheet() } }
        )) { route in
            MiniAppView(root: route, closable: true)
        }
    }
}

struct MainTabView: View {
    var body: some View {
        TabView {
            AppsView()
                .tabItem { Label("Apps", systemImage: "square.grid.2x2") }
            DiagnosticsView()
                .tabItem { Label("Diagnostics", systemImage: "stethoscope") }
        }
    }
}
