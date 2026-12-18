import Foundation

/// Small flags shared between the app and the widget extension through the App Group's UserDefaults
/// (falls back to the process-local defaults when the group is unavailable). Used for Diagnostics.
public struct SharedState: Sendable {
    public let suiteName: String

    public init(suiteName: String) { self.suiteName = suiteName }

    public static var shared: SharedState { SharedState(suiteName: AppConfig.current.appGroup) }

    private var defaults: UserDefaults { UserDefaults(suiteName: suiteName) ?? .standard }

    public var lastSilentPush: Date? {
        get { defaults.object(forKey: "lastSilentPush") as? Date }
        nonmutating set { defaults.set(newValue, forKey: "lastSilentPush") }
    }

    public var apnsToken: String? {
        get { defaults.string(forKey: "apnsToken") }
        nonmutating set { defaults.set(newValue, forKey: "apnsToken") }
    }

    public var apnsTokenUploadedAt: Date? {
        get { defaults.object(forKey: "apnsTokenUploadedAt") as? Date }
        nonmutating set { defaults.set(newValue, forKey: "apnsTokenUploadedAt") }
    }

    public var apnsError: String? {
        get { defaults.string(forKey: "apnsError") }
        nonmutating set { defaults.set(newValue, forKey: "apnsError") }
    }

    public var widgetPushToken: String? {
        get { defaults.string(forKey: "widgetPushToken") }
        nonmutating set { defaults.set(newValue, forKey: "widgetPushToken") }
    }

    public var widgetPushUploadedAt: Date? {
        get { defaults.object(forKey: "widgetPushUploadedAt") as? Date }
        nonmutating set { defaults.set(newValue, forKey: "widgetPushUploadedAt") }
    }

    public func wipe() {
        for key in ["lastSilentPush", "apnsToken", "apnsTokenUploadedAt", "apnsError", "widgetPushToken", "widgetPushUploadedAt"] {
            defaults.removeObject(forKey: key)
        }
    }
}

public enum PushTokenUploader {
    public static func hex(_ token: Data) -> String {
        token.map { String(format: "%02x", $0) }.joined()
    }

    /// Uploads an APNs or widget push token with the stored credential and records the outcome in
    /// `SharedState`. Safe to call from the widget extension.
    public static func upload(
        kind: PushTokenKind, token: Data,
        credentials: CredentialStore = .shared, state: SharedState = .shared,
        environment: APNsEnvironment = AppConfig.current.apnsEnvironment
    ) async throws {
        let hex = hex(token)
        switch kind {
        case .apns: state.apnsToken = hex
        case .widget: state.widgetPushToken = hex
        }
        guard let creds = credentials.load() else { throw APIError.notPaired }
        let client = try APIClient(credentials: creds)
        try await client.registerToken(kind: kind, token: hex, environment: environment)
        switch kind {
        case .apns: state.apnsTokenUploadedAt = Date(); state.apnsError = nil
        case .widget: state.widgetPushUploadedAt = Date()
        }
    }
}
