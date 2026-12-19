import AppIntents
import SwiftUI
import WidgetCore
import WidgetKit

/// Tapped from a widget node with `change`: hands the operation to `TapSender`, which queues it in the App Group and sends
/// it (older queued taps of the widget first). WidgetKit reloads the timeline once `perform()` returns: online the server
/// has re-resolved the snapshot; offline the widget shows the tap's variant (or "N changes waiting") from the queue.
/// Only a refusal from the server (4xx) throws.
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
    /// The action's `variant` key (what the widget looks like after this tap); empty for none.
    @Parameter(title: "Variant") var variant: String

    init() {}

    init(definitionId: String, store: String, item: String, operation: ChangeOperation, variant: String?) {
        self.definitionId = definitionId
        self.store = store
        self.item = item
        self.op = operation.name
        self.add = operation.addAmount
        self.set = operation.setOption
        self.variant = variant ?? ""
    }

    func perform() async throws -> some IntentResult {
        guard let operation = ChangeOperation(op: op, add: add, set: set) else { throw ChangeValueError.failed(nil) }
        // `TapSender` gives the tap a fresh requestId and the phone's day; a revoked credential wipes local data.
        let outcome = await TapSender.shared.change(
            definitionId: definitionId, store: store, item: item, operation: operation, variant: variant
        )
        try TapIntentResult.check(outcome)
        return .result()
    }
}

enum ChangeValueError: Error, CustomLocalizedStringResourceConvertible {
    case notPaired
    case failed(String?)

    var localizedStringResource: LocalizedStringResource {
        switch self {
        case .notPaired: "This device isn't paired. Open widgfred to pair it again."
        case .failed(let message): LocalizedStringResource(stringLiteral: message ?? "Couldn't save. Try again.")
        }
    }
}

/// Turns a `TapOutcome` into the intent's result: sent and queued are both fine (the widget shows the queue's state).
enum TapIntentResult {
    static func check(_ outcome: TapOutcome) throws {
        switch outcome {
        case .sent, .queued: return
        case .notPaired: throw ChangeValueError.notPaired
        case .failed(let message): throw ChangeValueError.failed(message)
        }
    }
}

/// The widget's "Undo" button (shown for 60 s after a tap): undoes the definition's latest tap if it is still the one the
/// button was made for. Not sent yet: it is taken out of the queue; already on the server: `POST /v1/device/undo`.
struct UndoTapIntent: AppIntent {
    static let title: LocalizedStringResource = "Undo the last change"
    static var isDiscoverable: Bool { false }

    @Parameter(title: "Widget") var definitionId: String
    @Parameter(title: "Request") var requestId: String

    init() {}

    init(definitionId: String, requestId: String) {
        self.definitionId = definitionId
        self.requestId = requestId
    }

    func perform() async throws -> some IntentResult {
        switch await TapSender.shared.undoLastTap(definitionId: definitionId, requestId: requestId) {
        case .undone, .queued, .nothingToUndo:
            break
        case .notPaired:
            throw ChangeValueError.notPaired
        case .failed(let message):
            throw ChangeValueError.failed(message)
        }
        // Every widget of the definition drops its Undo button and shows the value as it was.
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}

extension ChangeStrategy {
    /// Widget strategy: the node becomes a plain-style `Button(intent:)`. Inside a `Link` (medium/large) it takes its own taps.
    /// A change whose operation can't be built (no `add` amount, no `set` option) stays plain content.
    static func widget(definitionId: String) -> ChangeStrategy {
        ChangeStrategy { action, content in
            guard let operation = action.operation else { return content }
            return AnyView(
                Button(intent: ChangeValueIntent(
                    definitionId: definitionId, store: action.store, item: action.item, operation: operation, variant: action.variant
                )) {
                    content.contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            )
        }
    }
}
