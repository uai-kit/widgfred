import SwiftUI
import WidgetCore
import WidgetKit

/// Whether this build can use iOS 26 widget push (needs an Xcode 26 build running on iOS 26).
enum WidgetPushSupport {
    static var isSupported: Bool {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) { return true }
        #endif
        return false
    }
}

struct DiagnosticsView: View {
    @Environment(AppModel.self) private var app
    @State private var tick = 0
    @State private var serverCheck: String?
    @State private var confirmUnpair = false
    @State private var busy = false

    private let state = SharedState.shared
    private let cache = SnapshotCache.shared

    var body: some View {
        let _ = tick // re-read shared state after actions
        NavigationStack {
            List {
                Section("Connection") {
                    row("API URL", app.credentials?.apiBaseURL ?? "—")
                    row("Device ID", app.credentials?.deviceId ?? "—")
                    row("Credential", CredentialStore.shared.location.rawValue)
                    if let serverCheck { row("Server check", serverCheck) }
                }

                Section("Push") {
                    row("APNs token", apnsStatus)
                    row("Widget push token", widgetPushStatus)
                    row("Last silent push", state.lastSilentPush.map { $0.formatted(date: .abbreviated, time: .standard) } ?? "never")
                    row("APNs environment", AppConfig.current.apnsEnvironment.rawValue)
                }

                Section("Cache") {
                    row("Location", cache.isAppGroup ? "App Group container" : "Caches fallback (App Group unavailable)")
                    row("Size", "\(cache.entryCount()) files · \(ByteCountFormatter.string(fromByteCount: Int64(cache.sizeInBytes()), countStyle: .file))")
                }

                Section("Offline taps") {
                    let totals = TapQueue.shared.totals()
                    row("Waiting to sync", "\(totals.waiting)")
                    row("Couldn't be saved", "\(totals.couldntSave)")
                    Button("Send now") {
                        Task {
                            let report = await TapSender.shared.flush()
                            if report.revoked { app.handleRevoked() }
                            WidgetCenter.shared.reloadAllTimelines()
                            tick += 1
                        }
                    }
                    .disabled(totals.waiting == 0)
                }

                Section("Actions") {
                    Button("Reload widgets") {
                        WidgetCenter.shared.reloadAllTimelines()
                    }
                    Button("Verify credential with server") { Task { await verify() } }.disabled(busy)
                    Button("Clear cache") {
                        cache.wipe()
                        WidgetCenter.shared.reloadAllTimelines()
                        tick += 1
                    }
                    Button("Unpair this device", role: .destructive) { confirmUnpair = true }
                }
            }
            .navigationTitle("Diagnostics")
            .refreshable { tick += 1 }
            .onAppear { tick += 1 }
            .confirmationDialog("Unpair this device?", isPresented: $confirmUnpair, titleVisibility: .visible) {
                Button("Unpair", role: .destructive) { Task { await app.unpair() } }
            } message: {
                Text("The credential and cached widgets are removed from this device.")
            }
        }
    }

    private var apnsStatus: String {
        if let error = state.apnsError { return "error: \(error)" }
        guard let token = state.apnsToken else { return "not registered" }
        let up = state.apnsTokenUploadedAt.map { "uploaded \($0.formatted(date: .omitted, time: .shortened))" } ?? "not uploaded yet"
        return "present (\(token.prefix(8))…), \(up)"
    }

    private var widgetPushStatus: String {
        guard WidgetPushSupport.isSupported else { return "unsupported (needs iOS 26 + Xcode 26 build)" }
        guard let token = state.widgetPushToken else { return "not received yet" }
        let up = state.widgetPushUploadedAt.map { "uploaded \($0.formatted(date: .omitted, time: .shortened))" } ?? "not uploaded yet"
        return "present (\(token.prefix(8))…), \(up)"
    }

    private func row(_ title: String, _ value: String) -> some View {
        LabeledContent(title) {
            Text(value).font(.callout).multilineTextAlignment(.trailing).textSelection(.enabled)
        }
    }

    private func verify() async {
        guard let client = app.client() else { return }
        busy = true
        defer { busy = false; tick += 1 }
        do {
            let me = try await client.me()
            serverCheck = "valid — \(me.name)"
        } catch APIError.revoked {
            app.handleRevoked()
        } catch {
            serverCheck = error.localizedDescription
        }
    }
}
