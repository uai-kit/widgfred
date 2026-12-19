import AppIntents
import WidgetCore

/// A published app that has a main view: the "Open mini app" intent's parameter (S8).
struct MiniAppEntity: AppEntity {
    static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Mini app")
    static let defaultQuery = MiniAppQuery()

    var id: String
    var name: String
    var summary: String?
    /// The main screen the intent opens.
    var home: String

    var displayRepresentation: DisplayRepresentation {
        if let summary, !summary.isEmpty {
            DisplayRepresentation(title: "\(name)", subtitle: "\(summary)")
        } else {
            DisplayRepresentation(title: "\(name)")
        }
    }

    init?(_ definition: DefinitionSummary) {
        guard let home = definition.home else { return nil }
        id = definition.id
        name = definition.name
        summary = definition.description
        self.home = home
    }
}

/// Published definitions with a main view: the App Group cache first, refreshed from the API in the background
/// (`DefinitionDirectory.cacheFirst`).
struct MiniAppQuery: EntityQuery {
    func entities(for identifiers: [String]) async throws -> [MiniAppEntity] {
        let wanted = Set(identifiers)
        return await DefinitionDirectory.withMainView(DefinitionDirectory.cacheFirst())
            .filter { wanted.contains($0.id) }
            .compactMap(MiniAppEntity.init)
    }

    func suggestedEntities() async throws -> [MiniAppEntity] {
        await DefinitionDirectory.withMainView(DefinitionDirectory.cacheFirst()).compactMap(MiniAppEntity.init)
    }
}

enum OpenMiniAppError: Error, CustomLocalizedStringResourceConvertible {
    case notPaired

    var localizedStringResource: LocalizedStringResource {
        switch self {
        case .notPaired: "Open Widgfred and pair this device first."
        }
    }
}

/// Opens Widgfred straight into a mini app as the whole app, exactly like tapping its widget (S1's launch gate treats
/// both the same). A turned-off app still opens: the mini app view shows that it is turned off (S5).
struct OpenMiniAppIntent: AppIntent {
    static let title: LocalizedStringResource = "Open mini app"
    static let description = IntentDescription("Opens one of your Widgfred mini apps.")
    static let openAppWhenRun = true

    @Parameter(title: "App")
    var app: MiniAppEntity

    static var parameterSummary: some ParameterSummary {
        Summary("Open \(\.$app)")
    }

    init() {}

    init(app: MiniAppEntity) { self.app = app }

    @MainActor
    func perform() async throws -> some IntentResult {
        let model = AppModel.shared
        guard model.isPaired else { throw OpenMiniAppError.notPaired }
        model.presentation.openFromWidget(ScreenRoute(definitionId: app.id, screen: app.home))
        return .result()
    }
}

/// "Open <app> in Widgfred" in Siri, Spotlight and Shortcuts. The app list is refreshed after the Apps list loads
/// (`updateAppShortcutParameters()`).
struct WidgfredShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: OpenMiniAppIntent(),
            phrases: ["Open \(\.$app) in \(.applicationName)"],
            shortTitle: "Open mini app",
            systemImageName: "square.grid.2x2"
        )
    }
}
