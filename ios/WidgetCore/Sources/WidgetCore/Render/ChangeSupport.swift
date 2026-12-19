import SwiftUI

/// How a node's `change` becomes a tap target. Injected by the host: the widget extension wraps the content in
/// `Button(intent: ChangeValueIntent(...))`, the app's screens in a `Button` that calls `APIClient.change`.
/// Without an injected strategy the content renders unwrapped (a `change` node is just its content).
public struct ChangeStrategy: Sendable {
    public typealias Builder = @MainActor @Sendable (ChangeAction, AnyView) -> AnyView

    private let builder: Builder

    public init(_ builder: @escaping Builder) { self.builder = builder }

    @MainActor public func callAsFunction(_ action: ChangeAction, _ content: AnyView) -> AnyView {
        builder(action, content)
    }

    /// Returns the content as is.
    public static let unwrapped = ChangeStrategy { _, content in content }
}

extension EnvironmentValues {
    @Entry public var changeStrategy: ChangeStrategy = .unwrapped
}

/// Wraps a node with `change` in the injected strategy. Sits outside `CommonModifier` (padding/background are part of
/// the tap target), like `CheckModifier`. The accessibility label is the server's ready-made `change.label`.
struct ChangeModifier: ViewModifier {
    let change: ChangeAction?
    @Environment(\.changeStrategy) private var strategy

    @ViewBuilder
    func body(content: Content) -> some View {
        if let change {
            if let label = change.accessibilityLabel {
                strategy(change, AnyView(content))
                    .accessibilityLabel(label)
            } else {
                strategy(change, AnyView(content))
            }
        } else {
            content
        }
    }
}
