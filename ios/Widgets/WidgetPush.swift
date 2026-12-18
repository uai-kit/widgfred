import SwiftUI
import WidgetKit

// ─────────────────────────────────────────────────────────────────────────────────────────────
// ⚠ UNVERIFIED against the Xcode 26 SDK.
//
// iOS 26 WidgetKit push updates. This file was written from memory of the iOS 26 API
// (`WidgetPushHandler`, `WidgetPushInfo`, `WidgetConfiguration.pushHandler(_:)`) on a machine that only has
// Xcode 16.4 / the iOS 18.5 SDK, where none of these symbols exist. The names, signatures and the exact
// `if #available` wiring below MUST be checked against Apple's current documentation the first time this is
// built with Xcode 26. Until then the compiler gate below compiles all of it away, and the verified update
// path is: silent push (app → reloadAllTimelines) + the `.after(nextRefresh)` timeline policy.
//
// Known open question: `widgfredPushHandler()` calls `.pushHandler` without an availability check. If
// Xcode 26 rejects that because the deployment target is iOS 17, the options are to raise the target, or to
// declare an iOS 26-only variant of the widget (WidgetBundleBuilder only supports `if #available` without
// `else`, so that needs care to avoid two widgets of the same kind). Check Apple's docs for the recommended pattern.
// ─────────────────────────────────────────────────────────────────────────────────────────────

#if compiler(>=6.2)
import WidgetCore

/// Receives the widget push token and uploads it (kind "widget") so the API can send
/// `apns-push-type: widgets` pushes to `<bundle id>.push-type.widgets`. ⚠ unverified
@available(iOS 26.0, *)
struct WidgfredWidgetPushHandler: WidgetPushHandler {
    func pushTokenDidChange(_ pushInfo: WidgetPushInfo, widgets: [WidgetInfo]) {
        let token = pushInfo.token
        Task {
            try? await PushTokenUploader.upload(kind: .widget, token: token)
        }
    }
}

extension WidgetConfiguration {
    /// ⚠ unverified: attaches the push handler on iOS 26+.
    func widgfredPushHandler() -> some WidgetConfiguration {
        pushHandler(WidgfredWidgetPushHandler.self)
    }
}

#else

extension WidgetConfiguration {
    /// No-op: the widget push API isn't in this SDK (needs Xcode 26 / Swift 6.2).
    func widgfredPushHandler() -> some WidgetConfiguration { self }
}

#endif
