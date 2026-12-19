import Foundation

/// The published definitions: `GET /v1/device/definitions`, falling back to the cached list (offline, or the API is
/// down). Shared by the widget's "Edit Widget" picker and the app's "Open mini app" intent.
public enum DefinitionDirectory {
    public static func load(
        credentials: CredentialStore = .shared,
        cache: SnapshotCache = .shared,
        state: SharedState = .shared,
        preferences: AppPreferences = .shared,
        makeClient: (Credentials) throws -> APIClient = { try APIClient(credentials: $0) }
    ) async -> [DefinitionSummary] {
        if let creds = credentials.load(), let client = try? makeClient(creds) {
            do {
                let list = try await client.definitions()
                cache.storeDefinitions(list)
                return list
            } catch APIError.revoked {
                Session.wipeLocalData(credentials: credentials, cache: cache, state: state, preferences: preferences)
                return []
            } catch {
                // fall through to the cache
            }
        }
        return cache.loadDefinitions()?.definitions ?? []
    }

    /// The apps that have a main view (the "Open mini app" intent's choices).
    public static func withMainView(_ definitions: [DefinitionSummary]) -> [DefinitionSummary] {
        definitions.filter { $0.home != nil }
    }
}
