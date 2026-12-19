import SwiftUI
import UIKit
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

/// The bar shown for 5 s after a tap: "Saved" or the offline wording, with Undo when the tap can be undone.
struct TapBar: Equatable {
    let id = UUID()
    let text: String
    let requestId: String?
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
    /// The loaded screen as shown, with the taps still queued on this phone applied (plan S6): the tap's variant root, or
    /// the loaded root. Nil until loaded.
    private(set) var shown: ScreenSnapshot?
    /// "Not synced" or "N changes waiting".
    private(set) var mark: PendingMark = .none
    /// True while a tap or an undo (and the reload after it) is in flight: further taps are ignored.
    private(set) var isTapping = false
    private(set) var bar: TapBar?
    /// Shows an alert with this text ("Couldn't save. Try again.", "Can't undo, it changed since", …).
    var alertMessage: String?

    var title: String? {
        if case .loaded(let s) = state { s.title } else { nil }
    }

    /// `refreshing`: reload in place (no spinner, keeps the current screen if the reload fails), used after a tap.
    /// Older taps saved on this phone go out first. Returns whether the screen loaded.
    @discardableResult
    func load(route: ScreenRoute, app: AppModel, refreshing: Bool = false) async -> Bool {
        guard let client = app.client() else {
            state = .failed(APIError.notPaired.localizedDescription)
            return false
        }
        if !refreshing { state = .loading }
        if await TapSender.shared.flush(definitionId: route.definitionId).revoked {
            app.handleRevoked()
            return false
        }
        defer { refreshDisplay() }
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

    /// Applies the queued taps to the loaded screen (the same choice as widgets).
    func refreshDisplay() {
        guard case .loaded(let screen) = state else {
            shown = nil
            mark = .none
            return
        }
        let choice = TapQueue.shared.display(for: screen)
        var copy = screen
        copy.root = choice.root
        shown = copy
        mark = choice.mark
    }

    private var loadedTimeZone: String? {
        if case .loaded(let s) = state { s.timeZone } else { nil }
    }

    /// Tap on a node with `check`: asks for the opposite of today's state as shown.
    func check(_ action: CheckAction, route: ScreenRoute, app: AppModel) async {
        let zone = loadedTimeZone
        await tap(route: route, app: app) {
            await TapSender.shared.check(
                definitionId: route.definitionId, list: action.list, item: action.item, done: !action.done,
                variant: action.variant, timeZone: zone
            )
        }
    }

    /// Tap on a node with `change`.
    func change(_ action: ChangeAction, route: ScreenRoute, app: AppModel) async {
        guard let operation = action.operation else {
            alertMessage = "Couldn't save. Try again."
            return
        }
        let zone = loadedTimeZone
        await tap(route: route, app: app) {
            await TapSender.shared.change(
                definitionId: route.definitionId, store: action.store, item: action.item, operation: operation,
                variant: action.variant, timeZone: zone
            )
        }
    }

    /// Sends a tap through the phone's queue, shows the bar, then reloads this screen and the widgets.
    /// Sent: if the quiet reload fails, load normally so the screen shows the error and Retry instead of the old state
    /// (a second tap on a stale button would send the same state again). Queued (offline): keep the loaded screen and show
    /// the tap's result from the queue, never the error.
    private func tap(route: ScreenRoute, app: AppModel, send: @MainActor () async -> TapOutcome) async {
        // One tap request at a time per screen (check-ins and value changes alike), so reloads never overlap.
        guard !isTapping else { return }
        guard app.client() != nil else {
            app.handleRevoked()
            return
        }
        isTapping = true
        defer { isTapping = false }
        let outcome = await send()
        switch outcome {
        case .notPaired:
            app.handleRevoked()
            return
        case .failed(let message):
            alertMessage = message
            refreshDisplay()
            return
        case .sent, .queued:
            break
        }
        WidgetCenter.shared.reloadAllTimelines()
        showBar(outcome.barText ?? TapWording.saved, requestId: TapQueue.shared.lastTap(definitionId: route.definitionId)?.requestId)
        if outcome == .sent {
            if !(await load(route: route, app: app, refreshing: true)) {
                await load(route: route, app: app)
            }
        } else {
            // Offline: show the tap's result from the queue now, and don't wait on the network again (the next tap,
            // screen load or app activation sends the queue).
            refreshDisplay()
        }
    }

    /// The bar's Undo: undoes the tap it was shown for, then reloads like a tap.
    func undo(route: ScreenRoute, app: AppModel) async {
        guard let requestId = bar?.requestId, !isTapping else { return }
        isTapping = true
        defer { isTapping = false }
        bar = nil
        switch await TapSender.shared.undoLastTap(definitionId: route.definitionId, requestId: requestId) {
        case .notPaired:
            app.handleRevoked()
            return
        case .failed(let message):
            alertMessage = message
            return
        case .queued:
            // Offline: the queue already shows the undone state; don't wait on the network again.
            WidgetCenter.shared.reloadAllTimelines()
            refreshDisplay()
            return
        case .undone, .nothingToUndo:
            break
        }
        WidgetCenter.shared.reloadAllTimelines()
        refreshDisplay()
        await load(route: route, app: app, refreshing: true)
    }

    /// Shows the bar for 5 s, announced to VoiceOver; with VoiceOver on it stays 15 s so Undo can be reached.
    private func showBar(_ text: String, requestId: String?) {
        let bar = TapBar(text: text, requestId: requestId)
        self.bar = bar
        let voiceOver = UIAccessibility.isVoiceOverRunning
        if voiceOver {
            UIAccessibility.post(notification: .announcement, argument: requestId == nil ? text : "\(text). Undo is available.")
        }
        let duration = voiceOver ? 15 : TapWording.barDuration
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(duration))
            if self?.bar?.id == bar.id { self?.bar = nil }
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
            .alert(model.alertMessage ?? "", isPresented: Binding(
                get: { model.alertMessage != nil },
                set: { if !$0 { model.alertMessage = nil } }
            )) {
                Button("OK", role: .cancel) {}
            }
            .task(id: route.id) { await model.load(route: route, app: app) }
    }

    /// A node with `check` becomes a plain `Button`; taps are ignored while a request is in flight.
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
            ScreenView(screen: model.shown ?? screen)
                .overlay(alignment: .top) {
                    if let text = model.mark.text {
                        Label(text, systemImage: "icloud.slash")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 4)
                            .background(.thinMaterial, in: Capsule())
                            .padding(.top, 4)
                    }
                }
                .safeAreaInset(edge: .bottom) {
                    if let bar = model.bar { barView(bar) }
                }
                .animation(.default, value: model.bar)
        }
    }

    private func barView(_ bar: TapBar) -> some View {
        HStack(spacing: 12) {
            Text(bar.text).font(.subheadline)
            Spacer(minLength: 0)
            if bar.requestId != nil {
                Button(TapWording.undoLabel) { Task { await model.undo(route: route, app: app) } }
                    .font(.subheadline.weight(.semibold))
                    .accessibilityLabel(TapWording.undoAccessibilityLabel)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .padding(.horizontal)
        .padding(.bottom, 8)
        .transition(.move(edge: .bottom).combined(with: .opacity))
    }
}
