import SwiftUI
import WidgetCore

/// S8: Home Screen icons can't be added programmatically, so the app shares its 1024×1024 icon and walks the user
/// through a Shortcuts shortcut ("Open mini app") that they add to the Home Screen with that icon.
struct AddToHomeScreenView: View {
    let definition: DefinitionSummary
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var iconFile: URL?
    @State private var iconFailed = false

    private var icon: AppIcon { AppIcon(definition: definition) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 20) {
                    AppIconView(icon: icon, size: 120)
                    Text(definition.name).font(.title3.bold())

                    VStack(spacing: 12) {
                        if let iconFile {
                            ShareLink(item: iconFile) {
                                Label("Save icon", systemImage: "square.and.arrow.down").frame(maxWidth: .infinity)
                            }
                            .buttonStyle(.borderedProminent)
                        } else if iconFailed {
                            Text("Couldn't make the icon image. You can pick any photo instead.")
                                .font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center)
                        }
                        Button {
                            if let url = URL(string: "shortcuts://") { openURL(url) }
                        } label: {
                            Label("Open Shortcuts", systemImage: "arrow.up.forward.app").frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.bordered)
                    }

                    VStack(alignment: .leading, spacing: 12) {
                        step(1, "Tap Save icon, then Save Image.")
                        step(2, "Open Shortcuts, tap +, add the action \"Open mini app\" and choose \(definition.name).")
                        step(3, "Tap the share button, then Add to Home Screen.")
                        step(4, "Tap the icon, choose Choose Photo, pick the saved icon and name it \(definition.name).")
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding()
            }
            .navigationTitle("Add to Home Screen")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } }
            }
        }
        .task { @MainActor in
            iconFile = AppIconRenderer.writePNG(icon: icon, name: definition.name)
            iconFailed = iconFile == nil
        }
    }

    private func step(_ number: Int, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text("\(number).").font(.callout.weight(.semibold)).foregroundStyle(.secondary)
            Text(text).font(.callout)
        }
    }
}
