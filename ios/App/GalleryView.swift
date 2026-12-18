import Observation
import SwiftUI
import WidgetCore

struct GalleryEntry: Identifiable {
    let definition: DefinitionSummary
    var snapshots: [Family: Snapshot] = [:]
    var errors: [Family: String] = [:]
    var id: String { definition.id }
}

@MainActor
@Observable
final class GalleryModel {
    var entries: [GalleryEntry] = []
    var isLoading = false
    var error: String?

    /// Fetches every published definition and every family it defines. Note: `GET /snapshots` registers an
    /// instance for each (definition, family) on this device, so opening the gallery subscribes the device
    /// to push fan-out for all of them (acceptable for the PoC; see ios/README.md).
    func load(app: AppModel) async {
        guard let client = app.client() else { return }
        isLoading = true
        error = nil
        defer { isLoading = false }
        do {
            let definitions = try await client.definitions()
            var results = definitions.map { GalleryEntry(definition: $0) }
            entries = results

            let fetched = await withTaskGroup(of: (Int, Family, Result<Snapshot, APIError>).self) { group in
                for (index, d) in definitions.enumerated() {
                    for family in d.families {
                        group.addTask {
                            do {
                                switch try await client.snapshot(definitionId: d.id, family: family) {
                                case .modified(let s, _): return (index, family, .success(s))
                                case .notModified: return (index, family, .failure(.invalidResponse))
                                }
                            } catch let e as APIError {
                                return (index, family, .failure(e))
                            } catch {
                                return (index, family, .failure(.transport(error)))
                            }
                        }
                    }
                }
                var all: [(Int, Family, Result<Snapshot, APIError>)] = []
                for await r in group { all.append(r) }
                return all
            }
            for (index, family, result) in fetched {
                switch result {
                case .success(let s): results[index].snapshots[family] = s
                case .failure(.revoked): app.handleRevoked(); return
                case .failure(let e): results[index].errors[family] = e.localizedDescription
                }
            }
            entries = results
        } catch APIError.revoked {
            app.handleRevoked()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// Every published definition rendered by the SAME `SnapshotView` the widget extension uses, at real
/// family point sizes, light and dark. This is the on-device ground truth for the builder's web preview.
struct GalleryView: View {
    @Environment(AppModel.self) private var app
    @State private var model = GalleryModel()

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 28) {
                    if let error = model.error {
                        Label(error, systemImage: "wifi.exclamationmark").foregroundStyle(.red)
                    }
                    if model.entries.isEmpty && !model.isLoading && model.error == nil {
                        ContentUnavailableView(
                            "No published widgets", systemImage: "square.dashed",
                            description: Text("Publish a widget in the builder, then pull to refresh.")
                        )
                    }
                    ForEach(model.entries) { entry in
                        DefinitionSection(entry: entry)
                    }
                }
                .padding()
            }
            .navigationTitle("Widgets")
            .overlay { if model.isLoading && model.entries.isEmpty { ProgressView() } }
            .refreshable { await model.load(app: app) }
            .task { await model.load(app: app) }
        }
    }
}

private struct DefinitionSection: View {
    let entry: GalleryEntry
    @Environment(AppModel.self) private var app

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(entry.definition.name).font(.headline)
                if let d = entry.definition.description, !d.isEmpty {
                    Text(d).font(.caption).foregroundStyle(.secondary)
                }
                Text("v\(entry.definition.version) · \(entry.definition.id)")
                    .font(.caption2.monospaced()).foregroundStyle(.tertiary)
            }
            ForEach(Family.allCases, id: \.self) { family in
                if entry.definition.families.contains(family) {
                    FamilyPreview(family: family, snapshot: entry.snapshots[family], error: entry.errors[family])
                }
            }
        }
        // Tapping a node with `open` in a rendered widget opens its screen, like tapping the real widget.
        .environment(\.openScreen, OpenScreenAction { [definitionId = entry.definition.id, app] open in
            app.present(definitionId: definitionId, open: open)
        })
    }
}

private struct FamilyPreview: View {
    let family: Family
    let snapshot: Snapshot?
    let error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("\(family.rawValue) · \(Int(family.referenceSize.width))×\(Int(family.referenceSize.height)) pt")
                .font(.caption).foregroundStyle(.secondary)
            if let snapshot {
                // Small fits side by side on a 6.1" iPhone; medium and large stack.
                let layout = family == .systemSmall ? AnyLayout(HStackLayout(spacing: 12)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
                layout {
                    ForEach([ColorScheme.light, .dark], id: \.self) { scheme in
                        SnapshotView(snapshot: snapshot, mode: .preview)
                            .environment(\.colorScheme, scheme)
                            .overlay(
                                RoundedRectangle(cornerRadius: widgetCornerRadius, style: .continuous)
                                    .strokeBorder(.separator, lineWidth: 0.5)
                            )
                    }
                }
            } else {
                Label(error ?? "Loading…", systemImage: error == nil ? "hourglass" : "exclamationmark.triangle")
                    .font(.caption).foregroundStyle(error == nil ? Color.secondary : Color.orange)
            }
        }
    }
}
