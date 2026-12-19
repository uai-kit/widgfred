import Observation
import SwiftUI
import UIKit
import WidgetCore
import WidgetKit

struct PairPrefill: Equatable {
    var code: String
    var api: String
}

@MainActor
@Observable
final class AppModel {
    static let shared = AppModel()

    private(set) var credentials: Credentials?
    /// Set by `widgfred://pair?...`; consumed by PairView.
    var pairPrefill: PairPrefill?
    var notice: String?
    /// Widget taps (`widgfred://open?...`) make the screen the whole app; gallery taps show a closable sheet.
    /// Shown by RootView.
    var presentation = MiniAppPresentation<ScreenRoute>()
    /// Apps turned off on this device (App Group preference). Mirrored here so views update when it changes.
    private(set) var disabledApps: Set<String> = []

    @ObservationIgnored private let store = CredentialStore.shared
    @ObservationIgnored private let cache = SnapshotCache.shared
    @ObservationIgnored private let state = SharedState.shared
    @ObservationIgnored private let preferences = AppPreferences.shared

    init() {
        credentials = store.load()
        disabledApps = preferences.disabledIds
    }

    var isPaired: Bool { credentials != nil }

    // MARK: App preferences

    func isEnabled(_ definitionId: String) -> Bool { !disabledApps.contains(definitionId) }

    /// Turns an app on or off for this device. The widgets read the same preference, so they reload.
    func setEnabled(_ enabled: Bool, definitionId: String) {
        preferences.setEnabled(enabled, for: definitionId)
        disabledApps = preferences.disabledIds
        WidgetCenter.shared.reloadAllTimelines()
    }

    func client() -> APIClient? {
        guard let credentials else { return nil }
        return try? APIClient(credentials: credentials)
    }

    // MARK: Deep link

    /// widgfred://pair?code=XXXX&api=<url-encoded API base URL>
    /// widgfred://open?definition=<id>&screen=<screen>&params=<URL-encoded JSON>
    func handle(url: URL) {
        if url.scheme == OpenLink.scheme, url.host == OpenLink.host {
            handleOpen(url: url)
            return
        }
        guard url.scheme == AppConfig.urlScheme, url.host == "pair",
              let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
        else { return }
        let code = items.first { $0.name == "code" }?.value ?? ""
        let api = items.first { $0.name == "api" }?.value ?? AppConfig.defaultAPIURL
        // Prefill only: pairing to an arbitrary server on a tap would be a phishing vector.
        pairPrefill = PairPrefill(code: code.uppercased(), api: api)
        notice = nil
    }

    private func handleOpen(url: URL) {
        guard let target = OpenLink.parse(url) else { return }
        guard isPaired else {
            // RootView shows the pairing screen; links are never replayed after pairing.
            notice = "Pair this device to open that screen."
            return
        }
        presentation.openFromWidget(ScreenRoute(target))
    }

    /// A tap on a node with `open` in the gallery: a closable sheet over the host.
    func present(definitionId: String, open: OpenAction) {
        guard isPaired else { return }
        presentation.openFromGallery(ScreenRoute(definitionId: definitionId, open: open))
    }

    /// The **Open** button of an app page: its main view as a closable sheet (nothing without a main view).
    func presentHome(of definition: DefinitionSummary) {
        guard isPaired, let target = definition.homeTarget else { return }
        presentation.openFromGallery(ScreenRoute(target))
    }

    // MARK: Pairing

    func pair(code: String, apiURL: String) async throws {
        let trimmed = apiURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let base = URL(string: trimmed), let scheme = base.scheme, ["http", "https"].contains(scheme), base.host != nil else {
            throw PairError.badURL
        }
        let device = UIDevice.current
        let request = PairRequest(
            code: code.trimmingCharacters(in: .whitespacesAndNewlines).uppercased(),
            name: device.name,
            model: Self.modelIdentifier,
            osVersion: device.systemVersion,
            appVersion: Self.appVersion,
            locale: Locale.current.identifier,
            timeZone: TimeZone.current.identifier
        )
        let response = try await APIClient(baseURL: base).pair(request)
        let creds = Credentials(apiBaseURL: base.absoluteString, deviceId: response.deviceId, token: response.token)
        do {
            try store.save(creds)
        } catch {
            throw PairError.keychain(error.localizedDescription)
        }
        credentials = creds
        pairPrefill = nil
        notice = nil
        registerForRemoteNotifications()
        WidgetCenter.shared.reloadAllTimelines()
    }

    enum PairError: LocalizedError {
        case badURL
        case keychain(String)
        var errorDescription: String? {
            switch self {
            case .badURL: "Enter a valid http(s) API URL, e.g. http://localhost:8787"
            case .keychain(let m): "Couldn't store the credential: \(m)"
            }
        }
    }

    // MARK: Push

    func registerForRemoteNotifications() {
        // Silent (content-available) pushes don't need notification authorization.
        UIApplication.shared.registerForRemoteNotifications()
    }

    func apnsTokenReceived(_ token: Data) async {
        do {
            try await PushTokenUploader.upload(kind: .apns, token: token)
        } catch APIError.revoked {
            handleRevoked()
        } catch APIError.notPaired {
            // Token arrived before pairing finished; it's re-uploaded on the next launch.
        } catch {
            state.apnsError = "Upload failed: \(error.localizedDescription)"
        }
    }

    func apnsRegistrationFailed(_ error: Error) {
        state.apnsError = error.localizedDescription
    }

    // MARK: Unpair / revoke

    /// 401 revoked → wipe everything and go back to pairing.
    func handleRevoked() {
        Session.wipeLocalData()
        credentials = nil
        disabledApps = preferences.disabledIds
        presentation = MiniAppPresentation()
        notice = "This device was unpaired from the server. Pair it again."
        WidgetCenter.shared.reloadAllTimelines()
    }

    /// Re-check the stored credential on launch/foreground (the widget may have wiped it on a 401).
    func syncWithStore() {
        let stored = store.load()
        disabledApps = preferences.disabledIds
        if stored != credentials {
            credentials = stored
            if stored == nil {
                presentation = MiniAppPresentation()
                notice = "This device was unpaired. Pair it again."
            }
        }
    }

    func unpair() async {
        if let client = client() { try? await client.unpair() }
        Session.wipeLocalData()
        credentials = nil
        disabledApps = preferences.disabledIds
        presentation = MiniAppPresentation()
        notice = nil
        WidgetCenter.shared.reloadAllTimelines()
    }

    // MARK: Device info

    static var modelIdentifier: String {
        if let sim = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] { return sim }
        var system = utsname()
        uname(&system)
        return withUnsafePointer(to: &system.machine) {
            $0.withMemoryRebound(to: CChar.self, capacity: Int(_SYS_NAMELEN)) { String(cString: $0) }
        }
    }

    static var appVersion: String {
        let info = Bundle.main.infoDictionary
        let short = info?["CFBundleShortVersionString"] as? String ?? "0"
        let build = info?["CFBundleVersion"] as? String ?? "0"
        return "\(short) (\(build))"
    }
}
