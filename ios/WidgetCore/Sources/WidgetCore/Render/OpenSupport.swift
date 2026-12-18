import SwiftUI

/// How a node's `open` becomes a tap target. Set by the host view (`SnapshotView`, `ScreenView`).
public enum OpenStrategy: Equatable, Sendable {
    /// No per-node handling (systemSmall widgets: `SnapshotView` applies `.widgetURL` instead).
    case none
    /// Medium/large widgets: `Link(destination: OpenLink.url(definitionId, open))`.
    case link(definitionId: String)
    /// In the app (gallery, screens): a plain `Button` calling the `openScreen` environment action.
    case button
}

/// Called with the node's `open` when a `.button` target is tapped.
public struct OpenScreenAction: Sendable {
    private let handler: @MainActor @Sendable (OpenAction) -> Void

    public init(_ handler: @escaping @MainActor @Sendable (OpenAction) -> Void) { self.handler = handler }

    @MainActor public func callAsFunction(_ open: OpenAction) { handler(open) }

    public static let noop = OpenScreenAction { _ in }
}

extension EnvironmentValues {
    @Entry public var openStrategy: OpenStrategy = .none
    @Entry public var openScreen: OpenScreenAction = .noop
}

/// Wraps a node in its tap target. Sits outside `CommonModifier`, so padding/background are part of the target.
struct OpenModifier: ViewModifier {
    let open: OpenAction?
    @Environment(\.openStrategy) private var strategy
    @Environment(\.openScreen) private var openScreen

    @ViewBuilder
    func body(content: Content) -> some View {
        if let open {
            switch strategy {
            case .none:
                content
            case .link(let definitionId):
                Link(destination: OpenLink.url(definitionId, open)) { content }
            case .button:
                Button { openScreen(open) } label: { content.contentShape(Rectangle()) }
                    .buttonStyle(.plain)
            }
        } else {
            content
        }
    }
}

/// Renders a resolved full screen (`ScreenSnapshot`). Nodes with `open` are buttons calling the `openScreen` action.
public struct ScreenView: View {
    public let screen: ScreenSnapshot

    public init(screen: ScreenSnapshot) { self.screen = screen }

    public var body: some View {
        Group {
            if screen.isSupported {
                NodeView(node: screen.root)
            } else {
                VStack(spacing: 8) {
                    Image(systemName: "arrow.down.app").font(.largeTitle)
                    Text(verbatim: "Update widgfred to show this screen").multilineTextAlignment(.center)
                }
                .foregroundStyle(.secondary)
                .padding()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background {
            if let background = screen.background { ColorFill(color: background).ignoresSafeArea() }
        }
        .environment(\.openStrategy, .button)
        .environment(\.isWidgetRendering, false)
    }
}
