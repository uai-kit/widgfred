import Foundation

/// Build-time identity, injected through Info.plist keys that expand Config.xcconfig values.
/// Defaults apply under `swift test` and when the keys are missing.
public struct AppConfig: Sendable {
    public var appGroup: String
    /// Full keychain access group (team prefix included), or nil when it can't be determined.
    public var keychainGroup: String?
    public var apnsEnvironment: APNsEnvironment

    public static let defaultAPIURL = "http://localhost:8787"
    public static let urlScheme = "widgfred"

    public init(appGroup: String, keychainGroup: String?, apnsEnvironment: APNsEnvironment) {
        self.appGroup = appGroup
        self.keychainGroup = keychainGroup
        self.apnsEnvironment = apnsEnvironment
    }

    public init(info: [String: Any]?) {
        func value(_ key: String) -> String? {
            guard let s = info?[key] as? String, !s.isEmpty, !s.contains("$(") else { return nil }
            return s
        }
        appGroup = value("WidgfredAppGroup") ?? "group.com.example.widgfred"
        keychainGroup = value("WidgfredKeychainGroup")
        apnsEnvironment = value("WidgfredAPNsEnvironment").flatMap(APNsEnvironment.init(rawValue:)) ?? .sandbox
    }

    public static let current = AppConfig(info: Bundle.main.infoDictionary)
}
