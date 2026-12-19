import SwiftUI
import WidgetCore
import WidgetKit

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

/// A mini app: a navigation stack of screens, each fetched live from `GET /v1/device/screens/...`. A node with
/// `open` inside a screen pushes the next one. `closable`: the first screen has a close button (gallery sheet);
/// opened from a widget it is the whole app and has none.
struct ScreenHost: View {
    let root: ScreenRoute
    let closable: Bool
    /// Mini app only: leaves it for the host, offered when a screen can't load (there is no close button).
    var exit: (() -> Void)? = nil
    @Environment(\.dismiss) private var dismiss
    @State private var path: [ScreenRoute] = []

    var body: some View {
        NavigationStack(path: $path) {
            page(root)
                .navigationDestination(for: ScreenRoute.self) { page($0) }
        }
    }

    private func page(_ route: ScreenRoute) -> some View {
        ScreenPage(route: route, close: closable ? { dismiss() } : nil, exit: exit, push: { open in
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
    /// True while a check-in request (and the reload after it) is in flight: further taps are ignored.
    private(set) var isChecking = false
    /// Shows the "Couldn't save your check-in" alert.
    var checkFailed = false
    /// True while a value change (and the reload after it) is in flight: further taps are ignored.
    private(set) var isChanging = false
    /// Shows the "Couldn't save. Try again." alert.
    var changeFailed = false
    var title: String? {
        if case .loaded(let s) = state { s.title } else { nil }
    }

    /// `refreshing`: reload in place (no spinner, keeps the current screen if the reload fails), used after a check-in.
    /// Returns whether the screen loaded.
    @discardableResult
    func load(route: ScreenRoute, app: AppModel, refreshing: Bool = false) async -> Bool {
        guard let client = app.client() else {
            state = .failed(APIError.notPaired.localizedDescription)
            return false
        }
        if !refreshing { state = .loading }
        do {
            let screen = try await client.screen(definitionId: route.definitionId, screen: route.screen, params: route.params)
            state = .loaded(screen)
            return true
        } catch APIError.revoked {
            app.handleRevoked()
        } catch APIError.notFound {
            if !refreshing { state = .failed("This screen no longer exists (the widget was unpublished or changed).") }
        } catch is CancellationError {
            // The view went away; keep the previous state.
        } catch {
            if !refreshing { state = .failed(error.localizedDescription) }
        }
        return false
    }

    /// Tap on a node with `check`: sets the opposite of today's state, then reloads this screen and the widgets.
    /// A failure leaves the screen as it was and raises the alert; a 401 goes through the app's revoke handling.
    func check(_ action: CheckAction, route: ScreenRoute, app: AppModel) async {
        // One tap request at a time per screen (check-ins and value changes alike), so reloads never overlap.
        guard !isChecking, !isChanging else { return }
        guard let client = app.client() else {
            checkFailed = true
            return
        }
        isChecking = true
        defer { isChecking = false }
        do {
            _ = try await client.check(definitionId: route.definitionId, list: action.list, item: action.item, done: !action.done)
        } catch APIError.revoked {
            app.handleRevoked()
            return
        } catch {
            checkFailed = true
            return
        }
        WidgetCenter.shared.reloadAllTimelines()
        // The check-in is saved. If the quiet reload fails, load normally so the screen shows the error and Retry
        // instead of the old state (a second tap on a stale button would send the same state again).
        if !(await load(route: route, app: app, refreshing: true)) {
            await load(route: route, app: app)
        }
    }
}

extension ScreenModel {
    /// Tap on a node with `change`: sends the operation with a fresh `requestId`, then reloads this screen and the widgets
    /// quietly, like `check`. A failure leaves the screen as it was and raises the alert; a 401 goes through the app's
    /// revoke handling.
    func change(_ action: ChangeAction, route: ScreenRoute, app: AppModel) async {
        guard !isChanging, !isChecking else { return }
        guard let operation = action.operation, let client = app.client() else {
            changeFailed = true
            return
        }
        isChanging = true
        defer { isChanging = false }
        do {
            _ = try await client.change(
                definitionId: route.definitionId, store: action.store, item: action.item,
                requestId: ChangeRequestID.make(), operation: operation
            )
        } catch APIError.revoked {
            app.handleRevoked()
            return
        } catch {
            changeFailed = true
            return
        }
        WidgetCenter.shared.reloadAllTimelines()
        // Saved. If the quiet reload fails, load normally so the screen shows the error and Retry instead of the old value.
        if !(await load(route: route, app: app, refreshing: true)) {
            await load(route: route, app: app)
        }
    }
}

struct ScreenPage: View {
    let route: ScreenRoute
    /// Nil: no close button.
    let close: (() -> Void)?
    let exit: (() -> Void)?
    let push: (OpenAction) -> Void

    @Environment(AppModel.self) private var app
    @State private var model = ScreenModel()

    var body: some View {
        content
            .navigationTitle(model.title ?? "")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if let close {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button(action: close) { Image(systemName: "xmark.circle.fill") }
                            .accessibilityLabel("Close")
                    }
                }
            }
            .environment(\.openScreen, OpenScreenAction { push($0) })
            .environment(\.checkStrategy, checkStrategy)
            .environment(\.changeStrategy, changeStrategy)
            .alert("Couldn't save. Try again.", isPresented: $model.changeFailed) {
                Button("OK", role: .cancel) {}
            }
            .alert("Couldn't save your check-in. Try again.", isPresented: $model.checkFailed) {
                Button("OK", role: .cancel) {}
            }
            .task(id: route.id) { await model.load(route: route, app: app) }
    }

    /// A node with `check` becomes a plain `Button`; double taps are ignored while the request is in flight.
    private var checkStrategy: CheckStrategy {
        let model = model, route = route, app = app
        return CheckStrategy { action, content in
            AnyView(
                Button {
                    Task { await model.check(action, route: route, app: app) }
                } label: {
                    content.contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            )
        }
    }

    /// A node with `change` becomes a plain `Button`; taps are ignored while a request is in flight.
    private var changeStrategy: ChangeStrategy {
        let model = model, route = route, app = app
        return ChangeStrategy { action, content in
            AnyView(
                Button {
                    Task { await model.change(action, route: route, app: app) }
                } label: {
                    content.contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            )
        }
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
                if let exit {
                    Button("Go to Widgfred", action: exit)
                }
            }
        case .loaded(let screen):
            ScreenView(screen: screen)
        }
    }
}
