import SwiftUI
import WidgetCore

/// A mini app as the whole app (widget, shortcut) or as a closable sheet (Open button, widget previews).
/// When the app is turned off on this device it shows that instead of the screen (S5).
struct MiniAppView: View {
    let root: ScreenRoute
    let closable: Bool
    /// Mini app only: leaves it for the hub.
    var exit: (() -> Void)? = nil
    @Environment(AppModel.self) private var app

    var body: some View {
        if app.isEnabled(root.definitionId) {
            ScreenHost(root: root, closable: closable, exit: exit)
        } else {
            MiniAppOffView(definitionId: root.definitionId, closable: closable, exit: exit)
        }
    }
}

/// "<name> is turned off" with **Turn on** and **Go to Widgfred** (a sheet offers **Close** instead).
struct MiniAppOffView: View {
    let definitionId: String
    let closable: Bool
    let exit: (() -> Void)?
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var name: String?

    var body: some View {
        ContentUnavailableView {
            Label("\(name ?? "This app") is turned off", systemImage: "power")
        } description: {
            Text("Turn it on to open it and to see its widgets again.")
        } actions: {
            Button("Turn on") { app.setEnabled(true, definitionId: definitionId) }
                .buttonStyle(.borderedProminent)
            if closable {
                Button("Close") { dismiss() }
            } else if let exit {
                Button("Go to Widgfred", action: exit)
            }
        }
        .task { name = SnapshotCache.shared.loadDefinitions()?.definitions.first { $0.id == definitionId }?.name }
    }
}
