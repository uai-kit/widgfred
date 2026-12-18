import Foundation
import Security

public struct Credentials: Codable, Equatable, Sendable {
    public var apiBaseURL: String
    public var deviceId: String
    public var token: String

    public init(apiBaseURL: String, deviceId: String, token: String) {
        self.apiBaseURL = apiBaseURL; self.deviceId = deviceId; self.token = token
    }
}

/// Where the credential currently lives; shown in Diagnostics.
public enum CredentialLocation: String, Sendable {
    case none = "none"
    case sharedGroup = "Keychain (shared access group)"
    /// Shared group unavailable (e.g. unsigned simulator build): the widget extension can NOT read it.
    case appOnly = "Keychain (app-private; extension can't read it)"
    case memory = "memory"
}

public protocol SecretStorage: Sendable {
    func read() -> Data?
    func write(_ data: Data) throws
    func delete()
    var location: CredentialLocation { get }
}

public struct CredentialStore: Sendable {
    private let storage: any SecretStorage

    public init(storage: any SecretStorage) { self.storage = storage }

    public static let shared = CredentialStore(
        storage: KeychainStorage(accessGroup: AppConfig.current.keychainGroup)
    )

    public func load() -> Credentials? {
        guard let data = storage.read() else { return nil }
        return try? JSONDecoder().decode(Credentials.self, from: data)
    }

    public func save(_ credentials: Credentials) throws {
        try storage.write(JSONEncoder().encode(credentials))
    }

    public func delete() { storage.delete() }

    public var location: CredentialLocation { storage.location }
}

public struct KeychainError: Error, Sendable, LocalizedError {
    public let status: OSStatus
    public var errorDescription: String? { "Keychain error \(status)" }
}

/// Generic-password item holding the JSON credential.
///
/// Accessibility is `kSecAttrAccessibleAfterFirstUnlock` (not `WhenUnlocked`): WidgetKit reloads timelines
/// in the background while the phone is locked (after the first unlock since boot), and the extension must
/// still read the token to fetch the snapshot. `WhenUnlocked` would make every locked-phone reload fail.
///
/// The shared access group is used when the entitlement is present. Without it (simulator build with
/// CODE_SIGNING_ALLOWED=NO, or a bundle prefix not matching a provisioning profile) the keychain returns
/// errSecMissingEntitlement; we then fall back to the app's default group so pairing still works in the
/// app, but the extension won't see the item.
public struct KeychainStorage: SecretStorage {
    public let service: String
    public let account: String
    public let accessGroup: String?

    public init(service: String = "widgfred.device-credential", account: String = "device", accessGroup: String?) {
        self.service = service
        self.account = account
        self.accessGroup = accessGroup
    }

    private func baseQuery(group: String?) -> [String: Any] {
        var q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        #if os(iOS)
        if let group { q[kSecAttrAccessGroup as String] = group }
        #endif
        return q
    }

    private var groups: [String?] {
        #if os(iOS)
        accessGroup.map { [$0, nil] } ?? [nil]
        #else
        [nil]
        #endif
    }

    public func read() -> Data? {
        for group in groups {
            var q = baseQuery(group: group)
            q[kSecReturnData as String] = true
            q[kSecMatchLimit as String] = kSecMatchLimitOne
            var out: CFTypeRef?
            if SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data { return data }
        }
        return nil
    }

    public func write(_ data: Data) throws {
        delete()
        var lastStatus: OSStatus = errSecParam
        for group in groups {
            var q = baseQuery(group: group)
            q[kSecValueData as String] = data
            q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
            lastStatus = SecItemAdd(q as CFDictionary, nil)
            if lastStatus == errSecSuccess { return }
            guard lastStatus == errSecMissingEntitlement else { break }
        }
        throw KeychainError(status: lastStatus)
    }

    public func delete() {
        for group in groups { SecItemDelete(baseQuery(group: group) as CFDictionary) }
    }

    public var location: CredentialLocation {
        #if os(iOS)
        if let accessGroup {
            var q = baseQuery(group: accessGroup)
            q[kSecReturnData as String] = true
            if SecItemCopyMatching(q as CFDictionary, nil) == errSecSuccess { return .sharedGroup }
        }
        #endif
        var q = baseQuery(group: nil)
        q[kSecReturnData as String] = true
        return SecItemCopyMatching(q as CFDictionary, nil) == errSecSuccess ? .appOnly : .none
    }
}

public final class InMemorySecretStorage: SecretStorage, @unchecked Sendable {
    private let lock = NSLock()
    private var data: Data?

    public init() {}
    public func read() -> Data? { lock.withLock { data } }
    public func write(_ data: Data) throws { lock.withLock { self.data = data } }
    public func delete() { lock.withLock { data = nil } }
    public var location: CredentialLocation { read() == nil ? .none : .memory }
}
