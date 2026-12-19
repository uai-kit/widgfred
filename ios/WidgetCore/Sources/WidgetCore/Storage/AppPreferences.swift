import Foundation

/// Per-device app preferences in the App Group's UserDefaults (shared by the app and the widget extension).
/// v1 has one: whether an app is turned on (default on). Only the turned-off ids are stored, so nothing is
/// written for apps left alone. Wiped on unpair/revoke with the other shared state.
public struct AppPreferences: Sendable {
    public let suiteName: String

    public init(suiteName: String) { self.suiteName = suiteName }

    public static var shared: AppPreferences { AppPreferences(suiteName: AppConfig.current.appGroup) }

    private static let disabledKey = "disabledApps"

    private var defaults: UserDefaults { UserDefaults(suiteName: suiteName) ?? .standard }

    public var disabledIds: Set<String> {
        Set(defaults.stringArray(forKey: Self.disabledKey) ?? [])
    }

    public func isEnabled(_ definitionId: String) -> Bool {
        !disabledIds.contains(definitionId)
    }

    public func setEnabled(_ enabled: Bool, for definitionId: String) {
        var disabled = disabledIds
        if enabled { disabled.remove(definitionId) } else { disabled.insert(definitionId) }
        if disabled.isEmpty {
            defaults.removeObject(forKey: Self.disabledKey)
        } else {
            defaults.set(disabled.sorted(), forKey: Self.disabledKey)
        }
    }

    public func wipe() {
        defaults.removeObject(forKey: Self.disabledKey)
    }
}
