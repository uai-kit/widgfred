import SwiftUI
import WidgetCore

/// One screen to show: which definition, which screen, with which params. `id` is unique per presentation so
/// opening the same screen twice still presents (or pushes) again.
struct ScreenRoute: Identifiable, Hashable {
    let id = UUID()
    let definitionId: String
    let screen: String
    let params: [String: ScalarValue]

    init(definitionId: String, screen: String, params: [String: ScalarValue] = [:]) {
        self.definitionId = definitionId; self.screen = screen; self.params = params
    }

    init(definitionId: String, open: OpenAction) {
        self.init(definitionId: definitionId, screen: open.screen, params: open.params)
    }

    init(_ target: OpenTarget) {
        self.init(definitionId: target.definitionId, screen: target.screen, params: target.params)
    }
}

/// Full-screen presentation of a widget's `open` target: a navigation stack of screens, each fetched live from
/// `GET /v1/device/screens/...`. A node with `open` inside a screen pushes the next one.
struct ScreenHost: View {
    let root: ScreenRoute
    @Environment(\.dismiss) private var dismiss
    @State private var path: [ScreenRoute] = []

    var body: some View {
        NavigationStack(path: $path) {
            page(root)
                .navigationDestination(for: ScreenRoute.self) { page($0) }
        }
    }

    private func page(_ route: ScreenRoute) -> some View {
        ScreenPage(route: route, close: { dismiss() }, push: { open in
            path.append(ScreenRoute(definitionId: route.definitionId, open: open))
        })
    }
}

@MainActor
@Observable
final class ScreenModel {
    enum State {
        case loading
        case loaded(ScreenSnapshot)
        case failed(String)
    }

    private(set) var state: State = .loading
    var title: String? {
        if case .loaded(let s) = state { s.title } else { nil }
    }

    func load(route: ScreenRoute, app: AppModel) async {
        guard let client = app.client() else {
            state = .failed(APIError.notPaired.localizedDescription)
            return
        }
        state = .loading
        do {
            let screen = try await client.screen(definitionId: route.definitionId, screen: route.screen, params: route.params)
            state = .loaded(screen)
        } catch APIError.revoked {
            app.handleRevoked()
        } catch APIError.notFound {
            state = .failed("This screen no longer exists (the widget was unpublished or changed).")
        } catch is CancellationError {
            // The view went away; keep the previous state.
        } catch {
            state = .failed(error.localizedDescription)
        }
    }
}

struct ScreenPage: View {
    let route: ScreenRoute
    let close: () -> Void
    let push: (OpenAction) -> Void

    @Environment(AppModel.self) private var app
    @State private var model = ScreenModel()

    var body: some View {
        content
            .navigationTitle(model.title ?? "")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(action: close) { Image(systemName: "xmark.circle.fill") }
                        .accessibilityLabel("Close")
                }
            }
            .environment(\.openScreen, OpenScreenAction { push($0) })
            .task(id: route.id) { await model.load(route: route, app: app) }
    }

    @ViewBuilder
    private var content: some View {
        switch model.state {
        case .loading:
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        case .failed(let message):
            ContentUnavailableView {
                Label("Couldn't open the screen", systemImage: "exclamationmark.triangle")
            } description: {
                Text(message)
            } actions: {
                Button("Retry") { Task { await model.load(route: route, app: app) } }
                    .buttonStyle(.borderedProminent)
            }
        case .loaded(let screen):
            ScreenView(screen: screen)
        }
    }
}
