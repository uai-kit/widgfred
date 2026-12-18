import SwiftUI
import XCTest
@testable import WidgetCore

final class RenderTests: XCTestCase {
    /// Renders every golden fixture (light + dark) at its family size with ImageRenderer.
    @MainActor
    func testRendersEveryFixtureWithoutCrashing() throws {
        for file in try Repo.fixtureFiles() {
            let snapshot = try JSONDecoder().decode(Snapshot.self, from: Data(contentsOf: file))
            for scheme in [ColorScheme.light, .dark] {
                let view = SnapshotView(snapshot: snapshot, mode: .preview).environment(\.colorScheme, scheme)
                let renderer = ImageRenderer(content: view)
                renderer.scale = 1
                let size = snapshot.family.referenceSize
                XCTAssertEqual(renderer.cgImage?.width, Int(size.width), "\(file.lastPathComponent) \(scheme)")
                XCTAssertEqual(renderer.cgImage?.height, Int(size.height), "\(file.lastPathComponent) \(scheme)")
            }
        }
    }

    @MainActor
    func testPlaceholderAndUnsupportedRender() throws {
        for family in Family.allCases {
            let renderer = ImageRenderer(content: SnapshotView(snapshot: PlaceholderSnapshot.make(family: family)))
            XCTAssertNotNil(renderer.cgImage)
        }
        var future = PlaceholderSnapshot.make(family: .systemSmall)
        future.schemaVersion = 99
        XCTAssertNotNil(ImageRenderer(content: SnapshotView(snapshot: future)).cgImage)
    }

    func testGradientAngleMapping() {
        let (s, e) = WidgetColor.gradientPoints(angle: 180) // CSS 180deg = top → bottom
        XCTAssertEqual(s.y, 0, accuracy: 1e-9)
        XCTAssertEqual(e.y, 1, accuracy: 1e-9)
        XCTAssertEqual(s.x, 0.5, accuracy: 1e-9)
        let (s2, e2) = WidgetColor.gradientPoints(angle: 90) // left → right
        XCTAssertEqual(s2.x, 0, accuracy: 1e-9)
        XCTAssertEqual(e2.x, 1, accuracy: 1e-9)
    }
}
