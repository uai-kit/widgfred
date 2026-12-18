import Foundation

enum Repo {
    /// <repo>/ios/WidgetCore/Tests/WidgetCoreTests/TestSupport.swift → <repo>
    static var root: URL {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { url.deleteLastPathComponent() }
        return url
    }

    static var fixturesDir: URL { root.appendingPathComponent("packages/schema/fixtures/snapshots") }
    static var iconsJSON: URL { root.appendingPathComponent("packages/schema/src/icons.json") }

    static func fixtureFiles() throws -> [URL] {
        try FileManager.default.contentsOfDirectory(at: fixturesDir, includingPropertiesForKeys: nil)
            .filter { $0.pathExtension == "json" }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
    }
}
