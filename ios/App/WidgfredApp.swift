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
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active { model.syncWithStore() }
                }
        }
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        Group {
            if model.isPaired {
                MainTabView()
            } else {
                PairView()
            }
        }
        .fullScreenCover(item: $model.screenRoute) { route in
            ScreenHost(root: route)
        }
    }
}

struct MainTabView: View {
    var body: some View {
        TabView {
            GalleryView()
                .tabItem { Label("Widgets", systemImage: "square.grid.2x2") }
            DiagnosticsView()
                .tabItem { Label("Diagnostics", systemImage: "stethoscope") }
        }
    }
}
