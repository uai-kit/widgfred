import SwiftUI
import WidgetCore

struct PairView: View {
    @Environment(AppModel.self) private var model
    @State private var code = ""
    @State private var api = AppConfig.defaultAPIURL
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("Open **Devices → Add device** in the widgfred builder to get a pairing code. Scanning its QR code with the **Camera app** opens this app with the code already filled in; or type the 8-character code below.")
                        .font(.footnote)
                }

                if let notice = model.notice {
                    Section { Label(notice, systemImage: "exclamationmark.triangle").foregroundStyle(.orange) }
                }

                Section("Pairing code") {
                    TextField("ABCD2345", text: $code)
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled()
                        .font(.system(.title3, design: .monospaced))
                        .onChange(of: code) { _, new in code = String(new.uppercased().prefix(12)) }
                }

                Section {
                    TextField("http://localhost:8787", text: $api)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } header: {
                    Text("API URL")
                } footer: {
                    Text("`http://localhost:8787` works in the simulator. On a physical device use your Mac's LAN address, e.g. `http://192.168.1.20:8787`.")
                }

                if let error {
                    Section { Label(error, systemImage: "xmark.octagon").foregroundStyle(.red) }
                }

                Section {
                    Button {
                        Task { await pair() }
                    } label: {
                        HStack {
                            Text("Pair this device")
                            if busy { Spacer(); ProgressView() }
                        }
                    }
                    .disabled(busy || code.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .navigationTitle("Pair device")
            .onAppear(perform: applyPrefill)
            .onChange(of: model.pairPrefill) { _, _ in applyPrefill() }
        }
    }

    private func applyPrefill() {
        guard let prefill = model.pairPrefill else { return }
        code = prefill.code
        api = prefill.api
        error = nil
    }

    private func pair() async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            try await model.pair(code: code, apiURL: api)
        } catch {
            self.error = error.localizedDescription
        }
    }
}
