import XCTest
@testable import WidgetCore

final class MiniAppPresentationTests: XCTestCase {
    typealias P = MiniAppPresentation<String>

    // MARK: launch gate (no hub flash before a mini app)

    func testAColdLaunchShowsNeitherHubNorMiniAppUntilItSettles() {
        var p = P()
        XCTAssertTrue(p.isLaunching)
        let launch = p.becameActive()
        XCTAssertTrue(p.isLaunching)
        p.launchSettled(launch)
        XCTAssertFalse(p.isLaunching)
        XCTAssertNil(p.miniApp)
    }

    func testAWidgetLinkDuringLaunchGoesStraightToTheMiniApp() {
        var p = P()
        let launch = p.becameActive()
        p.openFromWidget("habits")
        XCTAssertFalse(p.isLaunching)
        XCTAssertEqual(p.miniApp, "habits")
        p.launchSettled(launch)
        XCTAssertEqual(p.miniApp, "habits")
    }

    func testGoingToTheBackgroundStartsANewLaunch() {
        var p = P()
        p.launchSettled(p.becameActive())
        p.openFromWidget("habits")
        p.enteredBackground()
        XCTAssertTrue(p.isLaunching)
        XCTAssertNil(p.miniApp)
    }

    func testAStaleSettleFromAnEarlierLaunchIsIgnored() {
        var p = P()
        let first = p.becameActive()
        p.enteredBackground()
        _ = p.becameActive()
        p.launchSettled(first)
        XCTAssertTrue(p.isLaunching)
    }

    func testBecomingActiveAgainWithoutLeavingKeepsTheCurrentLaunch() {
        var p = P()
        p.launchSettled(p.becameActive())
        p.openFromWidget("habits")
        // e.g. after Control Center (inactive → active): no new launch.
        let again = p.becameActive()
        p.launchSettled(again)
        XCTAssertFalse(p.isLaunching)
        XCTAssertEqual(p.miniApp, "habits")
    }

    // MARK: presentation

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
        p.launchSettled(p.becameActive())
        XCTAssertFalse(p.isLaunching)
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
