import XCTest
@testable import WidgetCore

final class OpenLinkTests: XCTestCase {
    // Computed per links.ts `openUrl` (URLSearchParams): openUrl("wd_fixture_news", { screen: "article", params: { id: "n1" } })
    private let expectedArticleURL =
        "widgfred://open?definition=wd_fixture_news&screen=article&params=%7B%22id%22%3A%22n1%22%7D"

    func testBuildsExactURLForFixtureNode() throws {
        let snapshot = try JSONDecoder().decode(
            Snapshot.self, from: Data(contentsOf: Repo.fixturesDir.appendingPathComponent("news-medium.json"))
        )
        let open = try XCTUnwrap(snapshot.firstOpen)
        XCTAssertEqual(OpenLink.url(snapshot.definitionId, open).absoluteString, expectedArticleURL)
    }

    func testURLSearchParamsEncodingMatchesLinksTS() {
        // openUrl("d", { screen: "s", params: { title: "héllo wörld" } }): space → '+', UTF-8 percent-encoded.
        let url = OpenLink.url("d", OpenAction(screen: "s", params: ["title": .string("héllo wörld")]))
        XCTAssertEqual(url.absoluteString, "widgfred://open?definition=d&screen=s&params=%7B%22title%22%3A%22h%C3%A9llo+w%C3%B6rld%22%7D")
        // openUrl("d", { screen: "s" }) → params={}
        XCTAssertEqual(OpenLink.url("d", OpenAction(screen: "s")).absoluteString, "widgfred://open?definition=d&screen=s&params=%7B%7D")
        // Numbers and booleans stay JSON numbers/booleans: { page: 2, ok: true } (sorted keys; same object as JS).
        let typed = OpenLink.url("d", OpenAction(screen: "s", params: ["ok": .bool(true), "page": .number(2)]))
        XCTAssertEqual(typed.absoluteString, "widgfred://open?definition=d&screen=s&params=%7B%22ok%22%3Atrue%2C%22page%22%3A2%7D")
    }

    func testParsesWhatItBuilds() throws {
        let cases: [(String, OpenAction)] = [
            ("wd_1", OpenAction(screen: "article", params: ["id": .string("n1")])),
            ("wd_1", OpenAction(screen: "s")),
            // ids are plain identifiers (parse rejects anything else); arbitrary text lives in params
            ("wd_2-x", OpenAction(screen: "a_b", params: ["q": .string("a b+c&d=e%f/../x"), "n": .number(1.5), "i": .number(7), "t": .bool(true)])),
            ("wd_u", OpenAction(screen: "dias", params: ["título": .string("héllo wörld ✓ 日本語"), "s": .string("1")])),
        ]
        for (definitionId, open) in cases {
            let url = OpenLink.url(definitionId, open)
            let target = try XCTUnwrap(OpenLink.parse(url), url.absoluteString)
            XCTAssertEqual(target, OpenTarget(definitionId: definitionId, screen: open.screen, params: open.params))
            XCTAssertEqual(target.action, open)
        }
    }

    func testParseAcceptsPlusAndPercent20() throws {
        for sep in ["+", "%20"] {
            let url = try XCTUnwrap(URL(string: "widgfred://open?definition=d&screen=s&params=%7B%22t%22%3A%22a\(sep)b%22%7D"))
            XCTAssertEqual(OpenLink.parse(url)?.params, ["t": .string("a b")], sep)
        }
        // A literal '+' arrives as %2B and must stay a plus.
        let plus = try XCTUnwrap(URL(string: "widgfred://open?definition=d&screen=s&params=%7B%22t%22%3A%22a%2Bb%22%7D"))
        XCTAssertEqual(OpenLink.parse(plus)?.params, ["t": .string("a+b")])
    }

    /// Deep links can be fired by any web page or app, so their ids must not be able to pick another API route.
    func testParseRejectsIdsThatAreNotPlainIdentifiers() {
        let hostile = [
            "widgfred://open?definition=..%2F..%2Fdevice&screen=article",
            "widgfred://open?definition=wd_1&screen=a%2Fb",
            "widgfred://open?definition=wd_1%3Fx%3D1&screen=article",
            "widgfred://open?definition=wd_1&screen=..",
        ]
        for link in hostile {
            XCTAssertNil(OpenLink.parse(link), link)
        }
        XCTAssertNotNil(OpenLink.parse("widgfred://open?definition=wd_3f2a-1&screen=article_2"))
    }

    func testParseIsTolerant() throws {
        // Hand-written, unencoded params, as a shell user might type.
        XCTAssertEqual(OpenLink.parse("widgfred://open?definition=d&screen=article&params={\"id\":\"n1\"}")?.params, ["id": .string("n1")])
        // Missing / malformed / non-object params → screen opens without params.
        XCTAssertEqual(OpenLink.parse("widgfred://open?definition=d&screen=s"), OpenTarget(definitionId: "d", screen: "s"))
        XCTAssertEqual(OpenLink.parse("widgfred://open?definition=d&screen=s&params=%7Bnope")?.params, [:])
        XCTAssertEqual(OpenLink.parse("widgfred://open?definition=d&screen=s&params=%5B1%5D")?.params, [:])
        XCTAssertEqual(OpenLink.parse("widgfred://open?definition=d&screen=s&params=%7B%22a%22%3A%7B%7D%7D")?.params, [:])
        // Required parts.
        XCTAssertNil(OpenLink.parse("widgfred://open?screen=s"))
        XCTAssertNil(OpenLink.parse("widgfred://open?definition=d"))
        XCTAssertNil(OpenLink.parse("widgfred://open?definition=&screen=s"))
        XCTAssertNil(OpenLink.parse("widgfred://open"))
        // Other hosts / schemes.
        XCTAssertNil(OpenLink.parse("widgfred://pair?code=ABCD2345&api=http%3A%2F%2Flocalhost%3A8787"))
        XCTAssertNil(OpenLink.parse("https://open?definition=d&screen=s"))
        XCTAssertNil(OpenLink.parse("not a url"))
    }
}
