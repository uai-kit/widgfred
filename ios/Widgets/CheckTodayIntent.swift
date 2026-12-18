import AppIntents
import SwiftUI
import WidgetCore

/// Tapped from a widget node with `check`: sends the opposite of today's state (`!done`) to the API. A thin wrapper
/// around `APIClient.check`; WidgetKit reloads the timeline once `perform()` returns, and the server has already
/// re-resolved the snapshot, so the reload shows the new state. On failure it throws and nothing changes locally.
struct CheckTodayIntent: AppIntent {
    static let title: LocalizedStringResource = "Check today"
    static var isDiscoverable: Bool { false }

    @Parameter(title: "Widget") var definitionId: String
    @Parameter(title: "List") var list: String
    @Parameter(title: "Item") var item: String
    /// Today's state as the widget showed it; the request sets the opposite.
    @Parameter(title: "Done") var done: Bool

    init() {}

    init(definitionId: String, list: String, item: String, done: Bool) {
        self.definitionId = definitionId
        self.list = list
        self.item = item
        self.done = done
    }

    func perform() async throws -> some IntentResult {
        guard let credentials = CredentialStore.shared.load() else { throw CheckTodayError.notPaired }
        do {
            let client = try APIClient(credentials: credentials)
            _ = try await client.check(definitionId: definitionId, list: list, item: item, done: !done)
        } catch APIError.revoked {
            // Same as the timeline provider: a revoked credential is wiped locally.
            Session.wipeLocalData()
            throw CheckTodayError.notPaired
        } catch {
            throw CheckTodayError.failed
        }
        return .result()
    }
}

enum CheckTodayError: Error, CustomLocalizedStringResourceConvertible {
    case notPaired
    case failed

    var localizedStringResource: LocalizedStringResource {
        switch self {
        case .notPaired: "This device isn't paired. Open widgfred to pair it again."
        case .failed: "Couldn't save your check-in. Try again."
        }
    }
}

extension CheckStrategy {
    /// Widget strategy: the node becomes a plain-style `Button(intent:)`. Inside a `Link` (medium/large) it takes its own taps.
    static func widget(definitionId: String) -> CheckStrategy {
        CheckStrategy { action, content in
            AnyView(
                Button(intent: CheckTodayIntent(definitionId: definitionId, list: action.list, item: action.item, done: action.done)) {
                    content.contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            )
        }
    }
}
