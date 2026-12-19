import AppIntents
import SwiftUI
import WidgetCore

/// Tapped from a widget node with `check`: hands the opposite of today's state (`!done`) to `TapSender`, which queues and
/// sends it like `ChangeValueIntent`. Offline the reload shows the tap's variant from the queue; only a 4xx throws.
struct CheckTodayIntent: AppIntent {
    static let title: LocalizedStringResource = "Check today"
    static var isDiscoverable: Bool { false }

    @Parameter(title: "Widget") var definitionId: String
    @Parameter(title: "List") var list: String
    @Parameter(title: "Item") var item: String
    /// Today's state as the widget showed it; the request sets the opposite.
    @Parameter(title: "Done") var done: Bool
    /// The action's `variant` key; empty for none.
    @Parameter(title: "Variant") var variant: String

    init() {}

    init(definitionId: String, list: String, item: String, done: Bool, variant: String?) {
        self.definitionId = definitionId
        self.list = list
        self.item = item
        self.done = done
        self.variant = variant ?? ""
    }

    func perform() async throws -> some IntentResult {
        let outcome = await TapSender.shared.check(definitionId: definitionId, list: list, item: item, done: !done, variant: variant)
        try TapIntentResult.check(outcome)
        return .result()
    }
}

extension CheckStrategy {
    /// Widget strategy: the node becomes a plain-style `Button(intent:)`. Inside a `Link` (medium/large) it takes its own taps.
    static func widget(definitionId: String) -> CheckStrategy {
        CheckStrategy { action, content in
            AnyView(
                Button(intent: CheckTodayIntent(
                    definitionId: definitionId, list: action.list, item: action.item, done: action.done, variant: action.variant
                )) {
                    content.contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            )
        }
    }
}
