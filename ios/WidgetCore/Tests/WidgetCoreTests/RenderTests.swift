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
    func testRendersScreenFixturesWithoutCrashing() throws {
        let files = try Repo.screenFiles()
        XCTAssertFalse(files.isEmpty)
        for file in files {
            let screen = try JSONDecoder().decode(ScreenSnapshot.self, from: Data(contentsOf: file))
            for scheme in [ColorScheme.light, .dark] {
                let view = ScreenView(screen: screen)
                    .frame(width: 390, height: 700)
                    .environment(\.colorScheme, scheme)
                let renderer = ImageRenderer(content: view)
                renderer.scale = 1
                XCTAssertEqual(renderer.cgImage?.width, 390, "\(file.lastPathComponent) \(scheme)")
                XCTAssertEqual(renderer.cgImage?.height, 700, "\(file.lastPathComponent) \(scheme)")
            }
        }
    }

    @MainActor
    func testRendersOpenNodesInEveryStrategy() throws {
        let node = Node.vStack(VStackNode(children: [
            .text(TextNode(text: "tap me", common: CommonProps(open: OpenAction(screen: "article", params: ["id": .string("n1")])))),
            .scrollView(ScrollViewNode(spacing: 4, children: [.text(TextNode(text: "scroll"))])),
        ]))
        for strategy in [OpenStrategy.none, .link(definitionId: "wd_1"), .button] {
            let renderer = ImageRenderer(content: NodeView(node: node).frame(width: 200, height: 100).environment(\.openStrategy, strategy))
            XCTAssertNotNil(renderer.cgImage, "\(strategy)")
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
