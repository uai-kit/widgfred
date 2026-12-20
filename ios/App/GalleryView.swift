import Observation
import SwiftUI
import WidgetCore

/// The app page's **Widgets** section (S4): the definition rendered by the SAME `SnapshotView` the widget extension
/// uses, at real family point sizes, light and dark. This is the on-device ground truth for the builder's web preview.
/// (This was the Widgets tab's gallery; the tab is now the Apps hub and each app page shows its own previews.)
@MainActor
@Observable
final class WidgetPreviewsModel {
    var snapshots: [Family: Snapshot] = [:]
    var errors: [Family: String] = [:]

    /// Fetches the snapshot of each family the definition defines. Note: `GET /snapshots` registers an instance for
    /// each (definition, family) on this device, so opening an app page subscribes the device to push fan-out for it.
    func load(definition: DefinitionSummary, client: APIClient, app: AppModel) async {
        let id = definition.id
        let fetched = await withTaskGroup(of: (Family, Result<Snapshot, APIError>).self) { group in
            for family in definition.families {
                group.addTask {
                    do {
                        switch try await client.snapshot(definitionId: id, family: family) {
                        case .modified(let s, _): return (family, .success(s))
                        case .notModified: return (family, .failure(.invalidResponse))
                        }
                    } catch let e as APIError {
                        return (family, .failure(e))
                    } catch {
                        return (family, .failure(.transport(error)))
                    }
                }
            }
            var all: [(Family, Result<Snapshot, APIError>)] = []
            for await r in group { all.append(r) }
            return all
        }
        for (family, result) in fetched {
            switch result {
            case .success(let s):
                snapshots[family] = s
                errors[family] = nil
            case .failure(.revoked):
                app.handleRevoked()
                return
            case .failure(let e):
                if snapshots[family] == nil { errors[family] = e.localizedDescription }
            }
        }
    }
}

struct WidgetPreviewsView: View {
    let definition: DefinitionSummary
    let model: WidgetPreviewsModel
    @Environment(AppModel.self) private var app

    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            ForEach(Family.allCases, id: \.self) { family in
                if definition.families.contains(family) {
                    FamilyPreview(family: family, snapshot: model.snapshots[family], error: model.errors[family])
                }
            }
            if definition.families.isEmpty {
                Text("This app has no widgets.").font(.callout).foregroundStyle(.secondary)
            }
        }
        // Tapping a node with `open` in a rendered widget opens its screen, like tapping the real widget.
        .environment(\.openScreen, OpenScreenAction { [definitionId = definition.id, app] open in
            app.present(definitionId: definitionId, open: open)
        })
    }
}

/// The thin border around a preview, in the family's shape (none for the one-line Lock Screen size).
private struct Outline: View {
    let shape: FamilyShape

    var body: some View {
        switch shape {
        case .circle: Circle().strokeBorder(.separator, lineWidth: 0.5)
        case .roundedRectangle(let radius):
            RoundedRectangle(cornerRadius: CGFloat(radius), style: .continuous).strokeBorder(.separator, lineWidth: 0.5)
        case .none: EmptyView()
        }
    }
}

private struct FamilyPreview: View {
    let family: Family
    let snapshot: Snapshot?
    let error: String?

    var body: some View {
        // Label, outline, tint and backdrop come from WidgetCore (`Family.preview`); SnapshotView draws the tint and backdrop.
        let look = family.preview(lockScreenBackground: snapshot?.drawsLockScreenBackground ?? true)
        VStack(alignment: .leading, spacing: 6) {
            Text("\(look.label) · \(Int(family.referenceSize.width))×\(Int(family.referenceSize.height)) pt")
                .font(.caption).foregroundStyle(.secondary)
            if let snapshot {
                // Small and the Lock Screen sizes fit side by side on a 6.1" iPhone; medium and large stack.
                let sideBySide = family == .systemSmall || family == .accessoryCircular || family == .accessoryRectangular
                let layout = sideBySide ? AnyLayout(HStackLayout(spacing: 12)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
                layout {
                    ForEach([ColorScheme.light, .dark], id: \.self) { scheme in
                        SnapshotView(snapshot: snapshot, mode: .preview)
                            .environment(\.colorScheme, scheme)
                            .overlay { Outline(shape: look.shape) }
                    }
                }
            } else {
                Label(error ?? "Loading…", systemImage: error == nil ? "hourglass" : "exclamationmark.triangle")
                    .font(.caption).foregroundStyle(error == nil ? Color.secondary : Color.orange)
            }
        }
    }
}
