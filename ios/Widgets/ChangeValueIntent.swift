import AppIntents
import SwiftUI
import WidgetCore

/// Tapped from a widget node with `change`: sends the operation to `POST /v1/device/values` through
/// `APIClient.change`. WidgetKit reloads the timeline once `perform()` returns, and the server has already re-resolved
/// the snapshot. On failure it throws and nothing changes locally.
///
/// The operation travels as a string (`add`/`set`/`clear`/`today`) plus an `add` amount and a `set` option, so no
/// optional has to carry a null: a clear is just `op = "clear"`, which WidgetCore encodes as the explicit `"set":null`.
struct ChangeValueIntent: AppIntent {
    static let title: LocalizedStringResource = "Change a value"
    static var isDiscoverable: Bool { false }

    @Parameter(title: "Widget") var definitionId: String
    @Parameter(title: "Store") var store: String
    @Parameter(title: "Item") var item: String
    /// `add`, `set`, `clear` or `today`.
    @Parameter(title: "Operation") var op: String
    /// The amount of an `add` (negative removes); 0 for the other operations.
    @Parameter(title: "Add") var add: Int
    /// The option id of a `set`; empty for the other operations.
    @Parameter(title: "Set") var set: String

    init() {}

    init(definitionId: String, store: String, item: String, operation: ChangeOperation) {
        self.definitionId = definitionId
        self.store = store
        self.item = item
        self.op = operation.name
        self.add = operation.addAmount
        self.set = operation.setOption
    }

    func perform() async throws -> some IntentResult {
        guard let credentials = CredentialStore.shared.load() else { throw ChangeValueError.notPaired }
        guard let operation = ChangeOperation(op: op, add: add, set: set) else { throw ChangeValueError.failed }
        // One id per tap; `perform()` runs once per tap, so it is fresh each time and stays the same for this request.
        let requestId = ChangeRequestID.make()
        do {
            let client = try APIClient(credentials: credentials)
            _ = try await client.change(
                definitionId: definitionId, store: store, item: item, requestId: requestId, operation: operation
            )
        } catch APIError.revoked {
            // Same as the timeline provider: a revoked credential is wiped locally.
            Session.wipeLocalData()
            throw ChangeValueError.notPaired
        } catch {
            throw ChangeValueError.failed
        }
        return .result()
    }
}

enum ChangeValueError: Error, CustomLocalizedStringResourceConvertible {
    case notPaired
    case failed

    var localizedStringResource: LocalizedStringResource {
        switch self {
        case .notPaired: "This device isn't paired. Open widgfred to pair it again."
        case .failed: "Couldn't save. Try again."
        }
    }
}

extension ChangeStrategy {
    /// Widget strategy: the node becomes a plain-style `Button(intent:)`. Inside a `Link` (medium/large) it takes its own taps.
    /// A change whose operation can't be built (no `add` amount, no `set` option) stays plain content.
    static func widget(definitionId: String) -> ChangeStrategy {
        ChangeStrategy { action, content in
            guard let operation = action.operation else { return content }
            return AnyView(
                Button(intent: ChangeValueIntent(definitionId: definitionId, store: action.store, item: action.item, operation: operation)) {
                    content.contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            )
        }
    }
}
