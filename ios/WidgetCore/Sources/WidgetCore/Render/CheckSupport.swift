import SwiftUI

/// How a node's `check` becomes a tap target. Injected by the host: the widget extension wraps the content in
/// `Button(intent: CheckTodayIntent(...))`, the app's screens in a `Button` that calls `APIClient.check`.
/// Without an injected strategy the content renders unwrapped (a `check` node is just its content).
public struct CheckStrategy: Sendable {
    public typealias Builder = @MainActor @Sendable (CheckAction, AnyView) -> AnyView

    private let builder: Builder

    public init(_ builder: @escaping Builder) { self.builder = builder }

    @MainActor public func callAsFunction(_ action: CheckAction, _ content: AnyView) -> AnyView {
        builder(action, content)
    }

    /// Returns the content as is.
    public static let unwrapped = CheckStrategy { _, content in content }
}

extension EnvironmentValues {
    @Entry public var checkStrategy: CheckStrategy = .unwrapped
}

/// Wraps a node with `check` in the injected strategy. Sits outside `CommonModifier`, so padding/background are
/// part of the tap target (like `OpenModifier`).
struct CheckModifier: ViewModifier {
    let check: CheckAction?
    @Environment(\.checkStrategy) private var strategy

    @ViewBuilder
    func body(content: Content) -> some View {
        if let check {
            // VoiceOver hears the state, which the content only shows as a colour.
            strategy(check, AnyView(content))
                .accessibilityValue(check.accessibilityValue)
                .accessibilityAddTraits(check.done ? .isSelected : [])
        } else {
            content
        }
    }
}
