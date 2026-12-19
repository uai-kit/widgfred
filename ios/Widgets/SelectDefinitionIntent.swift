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
        return await DefinitionDirectory.cacheFirst().filter { wanted.contains($0.id) }.map(DefinitionEntity.init)
    }

    func suggestedEntities() async throws -> [DefinitionEntity] {
        await DefinitionDirectory.cacheFirst().map(DefinitionEntity.init)
    }
}

struct SelectDefinitionIntent: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Choose a widget"
    static let description = IntentDescription("Pick which widgfred widget to show.")

    @Parameter(title: "Widget")
    var definition: DefinitionEntity?
}
