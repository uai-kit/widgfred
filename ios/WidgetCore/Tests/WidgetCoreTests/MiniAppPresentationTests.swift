import XCTest
@testable import WidgetCore

final class MiniAppPresentationTests: XCTestCase {
    typealias P = MiniAppPresentation<String>

    func testWidgetTapMakesTheMiniAppTheWholeAppWithoutClose() {
        var p = P()
        p.openFromWidget("habits")
        XCTAssertEqual(p.miniApp, "habits")
        XCTAssertNil(p.sheet)
    }

    func testGalleryTapIsAClosableSheetOverTheHost() {
        var p = P()
        p.openFromGallery("habits")
        XCTAssertEqual(p.sheet, "habits")
        XCTAssertNil(p.miniApp)
        p.closeSheet()
        XCTAssertNil(p.sheet)
    }

    func testLeavingTheAppEndsTheMiniAppSoTheIconOpensTheHost() {
        var p = P()
        p.openFromWidget("habits")
        p.enteredBackground()
        XCTAssertNil(p.miniApp)
        // ...and the next widget tap opens it again.
        p.openFromWidget("habits")
        XCTAssertEqual(p.miniApp, "habits")
    }

    func testLeavingTheAppKeepsAGallerySheet() {
        var p = P()
        p.openFromGallery("habits")
        p.enteredBackground()
        XCTAssertEqual(p.sheet, "habits")
    }

    func testWidgetTapReplacesAnOpenSheetOrMiniApp() {
        var p = P()
        p.openFromGallery("a")
        p.openFromWidget("b")
        XCTAssertEqual(p.miniApp, "b")
        XCTAssertNil(p.sheet)
        p.openFromWidget("c")
        XCTAssertEqual(p.miniApp, "c")
    }

    func testEndingTheMiniAppShowsTheHost() {
        var p = P()
        p.openFromWidget("habits")
        p.endMiniApp()
        XCTAssertNil(p.miniApp)
    }

    func testCloseSheetNeverEndsAMiniApp() {
        var p = P()
        p.openFromWidget("habits")
        p.closeSheet()
        XCTAssertEqual(p.miniApp, "habits")
    }
}
