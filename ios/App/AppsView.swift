import Observation
import SwiftUI
import WidgetCore

@MainActor
@Observable
final class AppsModel {
    var definitions: [DefinitionSummary] = []
    var isLoading = false
    var error: String?

    func load(app: AppModel) async {
        guard let client = app.client() else { return }
        isLoading = true
        error = nil
        defer { isLoading = false }
        do {
            let list = try await client.definitions()
            definitions = list
            // The Open-mini-app intent and the widget picker read this cache; the shortcut phrases need a refresh (F14).
            SnapshotCache.shared.storeDefinitions(list)
            WidgfredShortcuts.updateAppShortcutParameters()
        } catch APIError.revoked {
            app.handleRevoked()
        } catch APIError.transport(let e) where (e as? URLError)?.code == .cancelled {
            // A pull to refresh replaced this request.
        } catch is CancellationError {
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// The hub (S3): one row per published definition. Tapping a row opens its app page.
struct AppsView: View {
    @Environment(AppModel.self) private var app
    @State private var model = AppsModel()

    var body: some View {
        NavigationStack {
            List {
                if let error = model.error {
                    Label(error, systemImage: "wifi.exclamationmark").foregroundStyle(.red)
                }
                if model.definitions.isEmpty && !model.isLoading && model.error == nil {
                    ContentUnavailableView(
                        "No published apps", systemImage: "square.dashed",
                        description: Text("Publish a widget in the builder, then pull to refresh.")
                    )
                }
                ForEach(model.definitions) { definition in
                    NavigationLink {
                        AppPageView(definition: definition)
                    } label: {
                        AppRow(definition: definition)
                    }
                }
            }
            .navigationTitle("Apps")
            .overlay { if model.isLoading && model.definitions.isEmpty { ProgressView() } }
            .refreshable { await model.load(app: app) }
            .task { await model.load(app: app) }
        }
    }
}

private struct AppRow: View {
    let definition: DefinitionSummary
    @Environment(AppModel.self) private var app

    var body: some View {
        HStack(spacing: 12) {
            AppIconView(icon: AppIcon(definition: definition), size: 48)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(definition.name).font(.headline)
                    if !app.isEnabled(definition.id) {
                        Text("Off")
                            .font(.caption2.weight(.semibold))
                            .padding(.horizontal, 6).padding(.vertical, 2)
                            .background(.quaternary, in: Capsule())
                            .foregroundStyle(.secondary)
                    }
                }
                if let d = definition.description, !d.isEmpty {
                    Text(d).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
                }
                if let updated = RelativeTime.updated(definition.publishedAt) {
                    Text(updated).font(.caption).foregroundStyle(.tertiary)
                }
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}
