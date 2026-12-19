import Observation
import SwiftUI
import WidgetCore
import WidgetKit

@MainActor
@Observable
final class AppPageModel {
    let definition: DefinitionSummary
    private(set) var info: AppInfo?
    private(set) var infoError: String?
    private(set) var events: [ActivityEvent] = []
    private(set) var activityError: String?
    private(set) var showsAllActivity = false
    private(set) var isLoadingActivity = false
    /// Previews are not fetched while the app is turned off (its widgets fetch nothing).
    private(set) var previewsEnabled = true
    let previews = WidgetPreviewsModel()
    /// Taps of this app saved on this phone and not sent yet, and the ones that couldn't be saved (plan S4).
    private(set) var pending = PendingCounts(waiting: 0, couldntSave: 0)
    private(set) var isSyncing = false

    static let recentCount = 20
    static let allCount = 200

    init(definition: DefinitionSummary) { self.definition = definition }

    var lines: [ActivityLine] { ActivityLine.lines(from: events) }
    /// There may be more than the latest 20.
    var canShowAll: Bool { !showsAllActivity && events.count >= Self.recentCount }

    func load(app: AppModel) async {
        pending = TapQueue.shared.counts(definitionId: definition.id)
        guard let client = app.client() else { return }
        async let details: Void = loadInfo(client: client, app: app)
        async let activity: Void = loadActivity(all: showsAllActivity, client: client, app: app)
        previewsEnabled = app.isEnabled(definition.id)
        async let widgets: Void = loadPreviews(client: client, app: app)
        _ = await (details, activity, widgets)
    }

    private func loadPreviews(client: APIClient, app: AppModel) async {
        guard previewsEnabled else { return }
        await previews.load(definition: definition, client: client, app: app)
    }

    /// After the on/off switch changes: fetch the previews once the app is on again.
    func enabledChanged(app: AppModel) async {
        previewsEnabled = app.isEnabled(definition.id)
        guard previewsEnabled, let client = app.client() else { return }
        await loadPreviews(client: client, app: app)
    }

    /// "Try now": sends this app's queued taps, then refreshes the widgets and the page.
    func syncNow(app: AppModel) async {
        guard !isSyncing else { return }
        isSyncing = true
        defer { isSyncing = false }
        let report = await TapSender.shared.flush(definitionId: definition.id)
        if report.revoked {
            app.handleRevoked()
            return
        }
        WidgetCenter.shared.reloadAllTimelines()
        await load(app: app)
    }

    /// "OK" next to "N couldn't be saved": the user has seen it.
    func dismissCouldntSave() {
        TapQueue.shared.acknowledgeCouldntSave(definitionId: definition.id)
        pending = TapQueue.shared.counts(definitionId: definition.id)
    }

    func showAll(app: AppModel) async {
        guard let client = app.client() else { return }
        await loadActivity(all: true, client: client, app: app)
    }

    private func loadInfo(client: APIClient, app: AppModel) async {
        do {
            info = try await client.appInfo(definitionId: definition.id)
            infoError = nil
        } catch APIError.revoked {
            app.handleRevoked()
        } catch APIError.notFound {
            infoError = "This app is no longer published."
        } catch {
            if !Self.isCancelled(error) { infoError = error.localizedDescription }
        }
    }

    private func loadActivity(all: Bool, client: APIClient, app: AppModel) async {
        isLoadingActivity = true
        defer { isLoadingActivity = false }
        do {
            events = try await client.activity(definitionId: definition.id, limit: all ? Self.allCount : Self.recentCount)
            showsAllActivity = all
            activityError = nil
        } catch APIError.revoked {
            app.handleRevoked()
        } catch APIError.notFound {
            activityError = "This app is no longer published."
        } catch {
            if !Self.isCancelled(error) { activityError = error.localizedDescription }
        }
    }

    private static func isCancelled(_ error: Error) -> Bool {
        if error is CancellationError { return true }
        if case APIError.transport(let e) = error { return (e as? URLError)?.code == .cancelled }
        return false
    }
}

/// An app's page (S4): header, Add to Home Screen, Widgets, Preferences, Activity, Data, Permissions, About.
struct AppPageView: View {
    let definition: DefinitionSummary
    @Environment(AppModel.self) private var app
    @State private var model: AppPageModel
    @State private var showAddToHome = false

    init(definition: DefinitionSummary) {
        self.definition = definition
        _model = State(initialValue: AppPageModel(definition: definition))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                header
                if model.pending.waiting > 0 || model.pending.couldntSave > 0 { sync }
                if definition.home != nil { addToHomeScreen }
                widgets
                preferences
                activity
                data
                permissions
                about
            }
            .padding()
        }
        .background(Color(.systemGroupedBackground))
        .navigationTitle(definition.name)
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await model.load(app: app) }
        .task { await model.load(app: app) }
        .onChange(of: app.isEnabled(definition.id)) { Task { await model.enabledChanged(app: app) } }
        .sheet(isPresented: $showAddToHome) { AddToHomeScreenView(definition: definition) }
    }

    // MARK: Sections

    private var header: some View {
        VStack(spacing: 10) {
            AppIconView(icon: AppIcon(definition: definition), size: 84)
            Text(definition.name).font(.title2.bold()).multilineTextAlignment(.center)
            if let d = definition.description, !d.isEmpty {
                Text(d).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
            }
            if definition.home != nil {
                Button {
                    app.presentHome(of: definition)
                } label: {
                    Text("Open").font(.headline).frame(minWidth: 120)
                }
                .buttonStyle(.borderedProminent)
                .padding(.top, 4)
            }
        }
        .frame(maxWidth: .infinity)
    }

    private var sync: some View {
        PageSection("Sync") {
            if let text = model.pending.waitingText {
                Label(text, systemImage: "icloud.slash").font(.callout)
            }
            if let text = model.pending.couldntSaveText {
                HStack {
                    Label(text, systemImage: "exclamationmark.triangle").font(.callout)
                    Spacer()
                    Button("OK") { model.dismissCouldntSave() }
                        .accessibilityLabel("Dismiss: \(text)")
                }
            }
            if model.pending.waiting > 0 {
                Button("Try now") { Task { await model.syncNow(app: app) } }
                    .disabled(model.isSyncing)
            }
        }
    }

    private var addToHomeScreen: some View {
        PageSection("Add to Home Screen") {
            Button { showAddToHome = true } label: {
                Label("Add to Home Screen", systemImage: "plus.app")
            }
        }
    }

    private var widgets: some View {
        // Not in a card: the previews are as wide as the real widgets.
        PageSection("Widgets", card: false) {
            if app.isEnabled(definition.id) {
                WidgetPreviewsView(definition: definition, model: model.previews)
            } else {
                Text("Turned off: its widgets don't update.").font(.callout).foregroundStyle(.secondary)
            }
        }
    }

    private var preferences: some View {
        PageSection("Preferences") {
            Toggle("Turned on", isOn: Binding(
                get: { app.isEnabled(definition.id) },
                set: { app.setEnabled($0, definitionId: definition.id) }
            ))
            Text("When it is off, its widgets say it is turned off and fetch nothing.")
                .font(.caption).foregroundStyle(.secondary)
        }
    }

    private var activity: some View {
        PageSection("Activity") {
            if let error = model.activityError {
                Text(error).font(.callout).foregroundStyle(.secondary)
            } else if model.lines.isEmpty {
                Text(model.isLoadingActivity ? "Loading…" : "No activity yet").font(.callout).foregroundStyle(.secondary)
            }
            ForEach(model.lines) { line in
                VStack(alignment: .leading, spacing: 1) {
                    Text(line.text).font(.callout)
                    Text(caption(for: line)).font(.caption).foregroundStyle(.secondary)
                }
            }
            if model.canShowAll {
                Button("Show all") { Task { await model.showAll(app: app) } }
                    .disabled(model.isLoadingActivity)
            }
        }
    }

    private func caption(for line: ActivityLine) -> String {
        var parts: [String] = []
        if let date = line.date { parts.append(RelativeTime.ago(date).capitalizedFirst) }
        if line.thisDevice { parts.append("This device") }
        return parts.joined(separator: " · ")
    }

    private var data: some View {
        PageSection("Data") {
            if let info = model.info {
                if info.data.lists.isEmpty && info.data.stores.isEmpty {
                    Text("Nothing stored").font(.callout).foregroundStyle(.secondary)
                }
                ForEach(info.data.lists, id: \.id) { list in
                    Text(list.text()).font(.callout)
                }
                ForEach(info.data.stores, id: \.id) { store in
                    Text(store.text()).font(.callout)
                }
            } else {
                detailsPlaceholder
            }
        }
    }

    private var permissions: some View {
        PageSection("Permissions") {
            if let info = model.info {
                ForEach(Array(info.permissions.enumerated()), id: \.offset) { _, permission in
                    Label(permission.text, systemImage: permission.symbol).font(.callout)
                }
            } else {
                detailsPlaceholder
            }
        }
    }

    @ViewBuilder
    private var detailsPlaceholder: some View {
        if let error = model.infoError {
            Text(error).font(.callout).foregroundStyle(.secondary)
        } else {
            ProgressView()
        }
    }

    private var about: some View {
        PageSection("About") {
            Text("Version \(model.info?.version ?? definition.version)").font(.callout)
            if let updated = RelativeTime.updatedOn(model.info?.publishedAt ?? definition.publishedAt) {
                Text(updated).font(.callout)
            }
            Text("Updates arrive automatically when the builder publishes")
                .font(.caption).foregroundStyle(.secondary)
        }
    }
}

private extension AppPermission {
    var symbol: String {
        switch self {
        case .network: "network"
        case .service: "link"
        case .secret: "key"
        case .checkins: "checkmark.circle"
        case .values: "square.and.pencil"
        case .push: "bell.badge"
        }
    }
}

private extension String {
    var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}

/// A titled group on the app page; `card` puts the rows on a rounded grouped background.
struct PageSection<Content: View>: View {
    let title: String
    let card: Bool
    let content: Content

    init(_ title: String, card: Bool = true, @ViewBuilder content: () -> Content) {
        self.title = title; self.card = card; self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
                .textCase(.uppercase).padding(.horizontal, 4)
                .accessibilityAddTraits(.isHeader)
            if card {
                VStack(alignment: .leading, spacing: 12) { content }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding()
                    .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            } else {
                content
            }
        }
    }
}
