import AppIntents
import WidgetCore

/// One published definition, as offered in the widget's "Edit Widget" picker.
struct DefinitionEntity: AppEntity {
    static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Widget")
    static let defaultQuery = DefinitionQuery()

    var id: String
    var name: String
    var summary: String?

    var displayRepresentation: DisplayRepresentation {
        if let summary, !summary.isEmpty {
            DisplayRepresentation(title: "\(name)", subtitle: "\(summary)")
        } else {
            DisplayRepresentation(title: "\(name)")
        }
    }

    init(_ definition: DefinitionSummary) {
        id = definition.id
        name = definition.name
        summary = definition.description
    }
}

struct DefinitionQuery: EntityQuery {
    func entities(for identifiers: [String]) async throws -> [DefinitionEntity] {
        let wanted = Set(identifiers)
        return await DefinitionDirectory.load().filter { wanted.contains($0.id) }.map(DefinitionEntity.init)
    }

    func suggestedEntities() async throws -> [DefinitionEntity] {
        await DefinitionDirectory.load().map(DefinitionEntity.init)
    }
}

struct SelectDefinitionIntent: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Choose a widget"
    static let description = IntentDescription("Pick which widgfred widget to show.")

    @Parameter(title: "Widget")
    var definition: DefinitionEntity?
}

/// GET /v1/device/definitions, falling back to the cached list (offline, or the API is down).
enum DefinitionDirectory {
    static func load() async -> [DefinitionSummary] {
        let cache = SnapshotCache.shared
        if let creds = CredentialStore.shared.load(), let client = try? APIClient(credentials: creds) {
            do {
                let list = try await client.definitions()
                cache.storeDefinitions(list)
                return list
            } catch APIError.revoked {
                Session.wipeLocalData()
                return []
            } catch {
                // fall through to the cache
            }
        }
        return cache.loadDefinitions()?.definitions ?? []
    }
}
