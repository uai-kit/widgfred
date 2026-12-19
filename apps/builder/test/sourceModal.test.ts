// The data source modal: pure draft logic (validation, names, stale results, stable rows) and render smoke tests.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { MAX_DATA_SOURCES, TEMPLATES, WidgetDefinitionSchema, type ValidationIssue, type WidgetDefinition } from "@widgfred/schema";
import { describe, expect, it } from "vitest";
import { DefinitionSettings } from "../src/editor/DefinitionSettings.tsx";
import { SourceModal } from "../src/editor/SourceModal.tsx";
import { WebApiEditor } from "../src/editor/WebApiEditor.tsx";
import { blankDefinition } from "../src/editor/nodeSpec.ts";
import { addScreen } from "../src/lib/screens.ts";
import {
  addRow, addSecretRow, addSourceBlockedReason, applyDraft, backNeedsConfirm, checkDraft, checkName, checkUrl, draftFromSource, draftToSource, hostOf,
  isDraftDirty, isStale, issuesForSource, locateSource, newHttpDraft, newRegisteredDraft, removeRow, problemSummary, removeSourceAt, renameRow,
  requestSignature, rowsFromRecord, setRowValue, suggestName, withUrl, type HttpDraft, type RegisteredDraft,
} from "../src/lib/sourceDraft.ts";
import { groupTemplates } from "../src/pages/WidgetsPage.tsx";
import { ConfirmDialog, Modal } from "../src/ui/Modal.tsx";
import { Tabs } from "../src/ui/Tabs.tsx";

const html = (el: Parameters<typeof renderToString>[0]) => renderToString(el).replace(/<!-- -->/g, "");
const base = (): WidgetDefinition => ({ id: "wd_1", ...blankDefinition() });
const none = new Set<string>();
const web = (patch: Partial<HttpDraft> = {}): HttpDraft => ({ ...newHttpDraft(none), name: "weather", nameTouched: true, url: "https://api.example.com/w", ...patch });
const reg = (patch: Partial<RegisteredDraft> = {}): RegisteredDraft => ({ ...newRegisteredDraft("ds_bookings_today", none), ...patch });

const INFO = [
  { ref: "ds_bookings_today", title: "Bookings today", description: "Today's check-ins.", schema: {}, sample: { count: 3, hotel: { name: "Mirador" } } },
  { ref: "ds_news_top", title: "Top news", description: "Latest stories.", schema: {}, sample: { items: [] } },
];

describe("draft validation", () => {
  it("accepts a valid web API draft", () => {
    const c = checkDraft(web(), none);
    expect(c.blocker).toBeNull();
    expect(c.url).toBeNull();
  });
  it("accepts a valid registered draft", () => {
    expect(checkDraft(reg({ name: "bookings", params: rowsFromRecord({ hotelId: "h1" }) }), none).blocker).toBeNull();
  });
  it.each([
    ["", /Enter the web address/],
    ["http://api.example.com", /https:\/\//],
    ["api.example.com/x", /must start with https:\/\//],
    ["https://", /Add the site/],
    ["https:///path", /Add the site/],
    ["https://exa mple.com", /spaces/],
    [`https://a.com/${"x".repeat(2000)}`, /too long/],
  ])("rejects the URL %j with a friendly message", (url, message) => {
    expect(checkUrl(url)).toMatch(message);
    expect(checkDraft(web({ url }), none).blocker).toMatch(message);
  });
  it("rejects invalid, reserved and duplicate names", () => {
    expect(checkName("1abc", none)).toMatch(/letters, digits/i);
    expect(checkName("my name", none)).not.toBeNull();
    expect(checkName("", none)).toMatch(/Give this data source a name/);
    expect(checkName("user", none)).toMatch(/already used by the widget/);
    expect(checkName("now", none)).toMatch(/already used by the widget/);
    expect(checkName("weather", new Set(["weather"]))).toMatch(/already have a data source called “weather”/);
    expect(checkName("weather", new Set(["other"]))).toBeNull();
    expect(checkDraft(web({ name: "now" }), none).blocker).toMatch(/“now”/);
    expect(checkDraft(web({ name: "weather" }), new Set(["weather"])).blocker).toMatch(/already have/);
  });
  it("flags bad header and parameter rows by row id", () => {
    const headers = [...rowsFromRecord({ "Bad Name": "x", A: "1", a: "2" }), { rid: "blank", name: "", value: "" }, { rid: "novalue", name: "", value: "v" }];
    const c = checkDraft(web({ headers }), none);
    expect(c.rows[headers[0]!.rid]).toMatch(/letters, digits/);
    expect(c.rows[headers[2]!.rid]).toMatch(/Another header/);
    expect(c.rows["novalue"]).toMatch(/Give this header a name/);
    expect(c.rows["blank"]).toBeUndefined();
    expect(c.blocker).toMatch(/^Fix header 1:/);
    const dup = checkDraft(reg({ name: "b", params: rowsFromRecord({ x: "1" }).concat(rowsFromRecord({ x: "2" })) }), none);
    expect(Object.values(dup.rows)).toEqual(["Another parameter already has this name."]);
  });
  it("blocks a too-long reshape and an oversized saved sample", () => {
    expect(checkDraft(web({ transform: "x".repeat(4001) }), none).blocker).toMatch(/Too long/);
    expect(checkDraft(web({ sample: { s: "x".repeat(70 * 1024) } }), none).blocker).toMatch(/64 KB/);
  });
  it("drafts round-trip to the source shape and are checked against the schema", () => {
    const ds = { id: "weather", http: { url: "https://api.example.com/w", headers: { Authorization: "Bearer {{ secrets.K }}" }, transform: "{ 'a': b }" }, sample: { b: 1 } };
    expect(draftToSource(draftFromSource(ds))).toEqual(ds);
    const params = { id: "b", ref: "ds_bookings_today", params: { hotelId: "h1", n: 5, flag: true } };
    expect(draftToSource(draftFromSource(params))).toEqual(params);
    // blank rows and empty transform never reach the definition
    expect(draftToSource(web({ headers: [{ rid: "x", name: "", value: "" }], transform: "  " }))).toEqual({ id: "weather", http: { url: "https://api.example.com/w" } });
  });
  it("detects unsaved changes", () => {
    const d = web();
    expect(isDraftDirty(d, { ...d, headers: addRow(d.headers) })).toBe(false); // an empty row is not a change
    expect(isDraftDirty(d, { ...d, url: "https://api.example.com/other" })).toBe(true);
  });
});

describe("name suggestion", () => {
  it.each([
    ["https://api.open-meteo.com/v1/forecast?x=1", "openMeteo"],
    ["https://api.github.com/repos", "github"],
    ["https://www.example.com", "example"],
    ["https://wttr.in/Madrid?format=j1", "wttr"],
    ["https://data.example.co.uk/x", "example"],
    ["https://localhost:8080/x", "localhost"],
    ["https://192.168.0.1/x", "api"],
    ["https://123.org/x", "api123"],
    ["", "api"],
    ["not a url", "api"],
  ])("%s → %s", (url, name) => expect(suggestName(url, none)).toBe(name));
  it("is unique and never user/now", () => {
    expect(suggestName("https://api.github.com", new Set(["github"]))).toBe("github2");
    expect(suggestName("https://user.com", none)).toBe("user2");
    expect(suggestName("https://now.sh", none)).toBe("now2");
  });
  it("the name follows the URL until the user types one", () => {
    const d = newHttpDraft(none);
    expect(withUrl(d, "https://api.open-meteo.com/x", none).name).toBe("openMeteo");
    expect(withUrl({ ...d, name: "mine", nameTouched: true }, "https://api.open-meteo.com/x", none).name).toBe("mine");
  });
  it("reads the host even with templates in the URL", () => {
    expect(hostOf("https://user:pw@api.x.com:8443/a/{{ user.name }}")).toBe("api.x.com");
    expect(hostOf("ftp://x")).toBeNull();
  });
});

describe("stale test results", () => {
  const sig = (d: HttpDraft) => requestSignature(d);
  it("the same request has the same signature, whatever the row ids", () => {
    const ds = { id: "w", http: { url: "https://a.com/x", headers: { A: "1" } } };
    expect(sig(draftFromSource(ds) as HttpDraft)).toBe(sig(draftFromSource(ds) as HttpDraft));
    expect(isStale(sig(web()), sig(web()))).toBe(false);
  });
  it("changing the URL, a header or the reshape makes a result stale; the name does not", () => {
    const tested = sig(web());
    expect(isStale(tested, sig(web({ url: "https://api.example.com/other" })))).toBe(true);
    expect(isStale(tested, sig(web({ headers: rowsFromRecord({ A: "1" }) })))).toBe(true);
    expect(isStale(tested, sig(web({ transform: "{ 'a': 1 }" })))).toBe(true);
    expect(isStale(tested, sig(web({ name: "renamed" })))).toBe(false);
    expect(isStale(tested, sig(web({ headers: [{ rid: "e", name: "", value: "" }] })))).toBe(false); // an empty row sends nothing
  });
  it("a missing result is always stale", () => expect(isStale(undefined, sig(web()))).toBe(true));
});

describe("header rows", () => {
  it("keep their id (and position) when renamed or edited", () => {
    const rows = rowsFromRecord({ A: "1", B: "2" });
    const [a, b] = rows;
    const renamed = renameRow(rows, a!.rid, "Alpha");
    expect(renamed.map((r) => r.rid)).toEqual([a!.rid, b!.rid]);
    expect(renamed.map((r) => r.name)).toEqual(["Alpha", "B"]);
    const typed = renameRow(renameRow(renamed, a!.rid, ""), a!.rid, "Z");
    expect(typed[0]).toEqual({ rid: a!.rid, name: "Z", value: "1" });
    expect(setRowValue(typed, b!.rid, "x")[1]).toEqual({ rid: b!.rid, name: "B", value: "x" });
    expect(removeRow(typed, a!.rid).map((r) => r.rid)).toEqual([b!.rid]);
  });
  it("new rows get fresh ids", () => {
    const rows = addRow(addRow([]));
    expect(new Set(rows.map((r) => r.rid)).size).toBe(2);
  });
  it("adds a secret as an Authorization header without clobbering one", () => {
    const rows = addSecretRow(addSecretRow([], "KEY"), "KEY");
    expect(rows.map((r) => [r.name, r.value])).toEqual([["Authorization", "Bearer {{ secrets.KEY }}"], ["Authorization-2", "Bearer {{ secrets.KEY }}"]]);
  });
  it("respects the header limit", () => {
    let rows = rowsFromRecord({});
    for (let i = 0; i < 25; i++) rows = addRow(rows, 20);
    expect(rows).toHaveLength(20);
    expect(addSecretRow(rows, "K")).toBe(rows);
  });
});

describe("adding a source through the draft", () => {
  it("produces a definition that passes the schema", () => {
    let d = base();
    d = applyDraft(d, web({ name: "weather", headers: addSecretRow([], "KEY"), transform: "{ 'temp': current.t }", sample: { current: { t: 1 } } }));
    d = applyDraft(d, reg({ name: "bookings", params: rowsFromRecord({ hotelId: "h1" }) }));
    expect(d.dataSources.map((s) => s.id)).toEqual(["weather", "bookings"]);
    const r = WidgetDefinitionSchema.safeParse(d);
    expect(r.success ? [] : r.error.issues).toEqual([]);
  });
  it("replaces in place when editing and removes by index", () => {
    let d = applyDraft(applyDraft(base(), web({ name: "a" })), web({ name: "b" }));
    d = applyDraft(d, web({ name: "a2" }), 0);
    expect(d.dataSources.map((s) => s.id)).toEqual(["a2", "b"]);
    expect(locateSource(d, 0, "a2")).toBe(0);
    expect(locateSource(d, 5, "b")).toBe(1);
    expect(locateSource(d, 0, "gone")).toBe(-1);
    expect(removeSourceAt(d, 0).dataSources.map((s) => s.id)).toEqual(["b"]);
  });
  it("refuses to go past the maximum", () => {
    let d = base();
    for (let i = 0; i < MAX_DATA_SOURCES; i++) d = applyDraft(d, web({ name: `s${i}` }));
    expect(d.dataSources).toHaveLength(MAX_DATA_SOURCES);
    expect(applyDraft(d, web({ name: "extra" }))).toBe(d);
    expect(addSourceBlockedReason(MAX_DATA_SOURCES)).toMatch(/up to 10 data sources/);
    expect(addSourceBlockedReason(MAX_DATA_SOURCES - 1)).toBeNull();
  });
  it("groups preview issues by source", () => {
    const issues = [
      { level: "error" as const, path: "/dataSources/1/http/transform", message: "bad" },
      { level: "warning" as const, path: "/dataSources/10/http", message: "other" },
      { level: "warning" as const, path: "/refresh/mode", message: "x" },
    ];
    expect(issuesForSource(issues, 1).map((i) => i.message)).toEqual(["bad"]);
    expect(issuesForSource(issues, 10).map((i) => i.message)).toEqual(["other"]);
    expect(issuesForSource(undefined, 0)).toEqual([]);
  });
});

describe("data list in the sidebar", () => {
  const def = (n = 2, mode: "push" | "interval" = "push"): WidgetDefinition => {
    const all: WidgetDefinition["dataSources"] = [
      { id: "bookings", ref: "ds_bookings_today", params: { hotelId: "h1" } },
      { id: "weather", http: { url: "https://api.example.com/w", headers: { Authorization: "Bearer {{ secrets.KEY }}" } }, sample: { t: 1 } },
      ...Array.from({ length: 8 }, (_, i) => ({ id: `extra${i}`, http: { url: `https://e${i}.example.com/` } })),
    ];
    return { ...base(), dataSources: all.slice(0, n), refresh: { mode, minIntervalMinutes: 15, fallbackIntervalMinutes: 45 } };
  };
  const settings = (d: WidgetDefinition, extra = {}) => html(createElement(DefinitionSettings, { def: d, sources: INFO, onChange: () => {}, ...extra }));

  it("lists one row per source with icon, name, secondary line and chips; no inline form", () => {
    const out = settings(def(), { issues: [{ level: "warning", path: "/dataSources/1/http/transform", message: "slow" }] });
    expect(out.match(/class="ds-row"/g)).toHaveLength(2);
    expect(out).toContain("lucide-database");
    expect(out).toContain("lucide-globe");
    expect(out).toContain("bookings");
    expect(out).toContain("Bookings today"); // registered: the source title
    expect(out).toContain("api.example.com"); // web API: the host
    expect(out).not.toContain("https://api.example.com/w"); // not the full URL
    expect(out).toContain("sample saved");
    expect(out).toContain("needs attention");
    expect(out).toContain("Add data source");
    expect(out).toContain("2 / 10");
    for (const inline of ["hotelId", "Test request", "Authorization", "Name used in bindings", "Add a data source…"]) expect(out).not.toContain(inline);
  });
  it("shows an empty state with the add button", () => {
    const out = settings(def(0));
    expect(out).toContain("No data yet");
    expect(out).toContain("btn btn-block btn-primary");
    expect(out).toContain("Add data source");
    expect(out).not.toContain('class="ds-row"');
  });
  it("disables the add button at the maximum and says why", () => {
    const out = settings(def(10));
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Add data source/s);
    expect(out).toContain("A widget can have up to 10 data sources. Remove one to add another.");
    expect(settings(def(9))).not.toContain('disabled=""');
  });
  it("shows the push-mode hint once, in push mode, for web API sources only", () => {
    const push = settings(def(2, "push"));
    expect(push.match(/data-hint="push-mode"/g)).toHaveLength(1);
    expect(push).toContain("Web APIs don&#x27;t signal changes; this widget updates every 45 minutes");
    expect(push).toContain("Switch to interval");
    expect(settings(def(2, "interval"))).not.toContain("Switch to interval");
    expect(settings(def(1, "push"))).not.toContain("Switch to interval"); // only a registered source
  });
});

describe("add data source modal", () => {
  const modal = (d = base(), extra = {}) => html(createElement(SourceModal, {
    mode: { type: "add" }, def: d, sources: INFO, secrets: [], onChange: () => {}, onClose: () => {}, ...extra,
  }));

  it("step 1 asks what kind of data, with Web API first, then the built-in list, then each registered source", () => {
    const out = modal();
    expect(out).toContain("What kind of data?");
    const web = out.indexOf("Web API");
    expect(web).toBeGreaterThan(-1);
    expect(web).toBeLessThan(out.indexOf("Built-in list"));
    expect(out.indexOf("Built-in list")).toBeLessThan(out.indexOf("Bookings today"));
    expect(out.indexOf("Bookings today")).toBeLessThan(out.indexOf("Top news"));
    expect(out).toContain("Latest stories.");
    expect(out.match(/class="kind-card"/g)).toHaveLength(5); // web API, built-in list, built-in values and the two registered sources
    expect(out).not.toContain("Add data source</button>"); // the primary only appears in step 2
  });
  it("step 1 still offers the web API while the sources load or fail", () => {
    expect(modal(base(), { sources: undefined })).toContain("Loading ready-made sources");
    const failed = modal(base(), { sources: undefined, sourcesError: new Error("boom") });
    expect(failed).toContain("Couldn’t load the ready-made sources: boom");
    expect(failed).toContain("kind-card");
  });
  it("the web API step renders URL, headers & secrets and Test request", () => {
    const d = newHttpDraft(none);
    const out = html(createElement(WebApiEditor, {
      draft: d, check: checkDraft(d, none), taken: none, onChange: () => {}, secrets: [{ name: "KEY", hosts: ["api.example.com"] }],
    }));
    expect(out).toContain("Name used in bindings");
    expect(out).toContain("Web address (URL)");
    expect(out).toContain("Headers &amp; secrets");
    expect(out).toContain("only sent to api.example.com");
    expect(out).toContain("Add as Authorization header");
    expect(out).toContain("Reshape the response (optional)");
    expect(out).toContain("Response");
    expect(out).toContain("Test request");
    expect(out).toContain("To test, fix this first: Enter the web address"); // disabled with its reason
    expect(out).toMatch(/<button[^>]*aria-disabled="true"[^>]*>(?:(?!<\/button>).)*Test request/s);
  });
  it("editing a web API source is prefilled, in an xl dialog, with Delete and a Save button that waits for a change", () => {
    const d: WidgetDefinition = { ...base(), dataSources: [{ id: "weather", http: { url: "https://api.example.com/w", headers: { Authorization: "x" } }, sample: { a: 1 } }] };
    const out = modal(d, { mode: { type: "edit", index: 0 } });
    expect(out).toContain("modal modal-xl");
    expect(out).toContain('value="https://api.example.com/w"');
    expect(out).toContain('value="Authorization"');
    expect(out).toContain("sample saved");
    expect(out).toContain("Delete");
    expect(out).toContain("Save changes");
    expect(out).toContain("Nothing has changed yet.");
    expect(out).toMatch(/<button[^>]*aria-disabled="true"[^>]*>Save changes/);
  });
  it("a registered source shows its description, parameters and a sample preview", () => {
    const d: WidgetDefinition = { ...base(), dataSources: [{ id: "bookings", ref: "ds_bookings_today", params: { hotelId: "h1" } }] };
    const out = modal(d, { mode: { type: "edit", index: 0 } });
    expect(out).toContain("Today&#x27;s check-ins.");
    expect(out).toContain('value="hotelId"');
    expect(out).toContain("What you get back");
    expect(out).toContain("Mirador");
    expect(out).not.toContain("modal-xl");
  });
});

describe("dialogs", () => {
  it("Modal is a labelled, modal dialog with a sticky footer", () => {
    const out = html(createElement(Modal, { title: "Hello", onClose: () => {}, footer: createElement("button", null, "Go"), footerStart: "Back" }, "body"));
    expect(out).toContain('role="dialog"');
    expect(out).toContain('aria-modal="true"');
    const labelled = /aria-labelledby="([^"]+)"/.exec(out)?.[1];
    expect(labelled).toBeTruthy();
    expect(out).toContain(`<h2 id="${labelled}">Hello</h2>`);
    expect(out).toContain("modal-foot");
    expect(out).toContain('aria-label="Close"');
  });
  it("Modal sizes and the two-column layout", () => {
    expect(html(createElement(Modal, { title: "t", onClose: () => {}, size: "wide" }, "x"))).toContain("modal modal-wide");
    expect(html(createElement(Modal, { title: "t", onClose: () => {}, size: "xl" }, "x"))).toContain("modal-body modal-body-split");
  });
  it("ConfirmDialog shows title, message and a destructive confirm button", () => {
    const out = html(createElement(ConfirmDialog, {
      title: "Delete the widget?", message: "This can’t be undone.", confirmLabel: "Delete widget", destructive: true, onConfirm: () => {}, onCancel: () => {},
    }));
    expect(out).toContain('role="alertdialog"');
    expect(out).toContain("Delete the widget?");
    expect(out).toContain("This can’t be undone.");
    expect(out).toMatch(/class="btn btn-danger"[^>]*>Delete widget/);
    expect(out).toContain(">Cancel<");
    expect(html(createElement(ConfirmDialog, { title: "t", message: "m", onConfirm: () => {}, onCancel: () => {} }))).toContain("btn btn-primary");
  });
  it("Tabs expose the tab pattern", () => {
    const out = html(createElement(Tabs<string>, { label: "View", tabs: [{ id: "a", label: "A" }, { id: "b", label: "B" }], value: "a", onChange: () => {}, children: "panel" }));
    expect(out).toContain('role="tablist"');
    expect(out.match(/role="tab"/g)).toHaveLength(2);
    expect(out).toContain('aria-selected="true"');
    expect(out).toContain('tabindex="-1"'); // roving tabindex: only the selected tab is a tab stop
    expect(out).toContain('role="tabpanel"');
    expect(/aria-labelledby="([^"]+)"/.exec(out)?.[1]).toBe(/<button[^>]*role="tab"[^>]*id="([^"]+)"[^>]*aria-selected="true"/.exec(out)?.[1]);
  });
});

describe("new things", () => {
  it("the list-detail screen starter binds params and is valid", () => {
    const def = addScreen(base(), "detail", "detail");
    expect(JSON.stringify(def.screens!.detail)).toContain("{{ params.title }}");
    expect(JSON.stringify(def.screens!.detail)).toContain("{{ params.text }}");
    const r = WidgetDefinitionSchema.safeParse(def);
    expect(r.success ? [] : r.error.issues).toEqual([]);
    expect(addScreen(base(), "blank1").screens!.blank1!.title).toBe("New screen");
  });
  it("templates with web API sources, built-in lists or built-in values are starter apps, the rest are business", () => {
    const http: WidgetDefinition = { ...base(), id: "h", dataSources: [{ id: "w", http: { url: "https://a.com/" } }] };
    const own = (d: object) => "http" in d || "tracker" in d || "store" in d;
    const g = groupTemplates([...TEMPLATES, http]);
    expect(g.starter).toContain(http);
    expect(g.starter.map((t) => t.id)).toEqual(expect.arrayContaining(["tpl_habit_tracker", "tpl_water", "tpl_days_since", "tpl_mood"]));
    expect(g.starter.every((t) => t.dataSources.some(own))).toBe(true);
    expect(g.business.every((t) => t.dataSources.every((d) => !own(d)))).toBe(true);
    expect(g.starter.length + g.business.length).toBe(TEMPLATES.length + 1);
    expect(g.business.length).toBeGreaterThan(0);
  });
});

// ───────────────────────── revise round 2 ─────────────────────────

describe("sources with preview problems (W4)", () => {
  const err = (message: string, path = "/dataSources/1/http/url"): ValidationIssue => ({ level: "error", path, message });
  const warn = (message: string, path = "/dataSources/1/http/transform"): ValidationIssue => ({ level: "warning", path, message });

  it("problemSummary leads with the first error, counts the rest", () => {
    expect(problemSummary([])).toBeNull();
    expect(problemSummary([warn("slow"), err("upstream answered 503")])).toEqual({ level: "error", message: "upstream answered 503", more: 1 });
    expect(problemSummary([warn("slow")])).toEqual({ level: "warning", message: "slow", more: 0 });
  });

  const sidebar = (issues: ValidationIssue[]) => {
    const d: WidgetDefinition = { ...base(), dataSources: [
      { id: "a", http: { url: "https://a.example.com/" } }, { id: "weather", http: { url: "https://api.example.com/w" } },
    ] };
    return html(createElement(DefinitionSettings, { def: d, sources: INFO, onChange: () => {}, issues }));
  };

  it("shows the first problem under the source's name without hovering, and how many more", () => {
    const out = sidebar([err("upstream answered 503"), warn("slow")]);
    expect(out).toMatch(/ds-problem ds-problem-error">.*?upstream answered 503/);
    expect(out).toContain("+1 more");
    expect(out).toContain("has an error");
    expect(out.match(/ds-problem /g)).toHaveLength(1); // only the source with problems
  });
  it("a source without problems shows no problem line", () => {
    expect(sidebar([])).not.toContain("ds-problem");
  });

  const edit = (issues?: ValidationIssue[]) => {
    const d: WidgetDefinition = { ...base(), dataSources: [{ id: "weather", http: { url: "https://api.example.com/w" } }] };
    return html(createElement(SourceModal, { mode: { type: "edit", index: 0 }, def: d, sources: INFO, secrets: [], onChange: () => {}, onClose: () => {}, issues }));
  };
  it("the configure step lists the source's issues at the top, calmly, with a hint to test again", () => {
    const out = edit([err("upstream answered 503"), warn("transform is slow")]);
    expect(out).toContain('role="status"');
    expect(out).toContain("source-issues");
    expect(out).toContain("upstream answered 503");
    expect(out).toContain("transform is slow");
    expect(out).toContain("Press Test request to check again");
    expect(out.indexOf("source-issues")).toBeLessThan(out.indexOf("Name used in bindings"));
    expect(out).not.toContain('role="alert"><ul'); // not an assertive alert
  });
  it("shows nothing when there are no issues", () => {
    expect(edit([])).not.toContain("source-issues");
    expect(edit(undefined)).not.toContain("source-issues");
  });
  it("a registered source gets the list too, with a hint that fits it", () => {
    const d: WidgetDefinition = { ...base(), dataSources: [{ id: "bookings", ref: "ds_bookings_today", params: {} }] };
    const out = html(createElement(SourceModal, {
      mode: { type: "edit", index: 0 }, def: d, sources: INFO, secrets: [], onChange: () => {}, onClose: () => {},
      issues: [{ level: "error", path: "/dataSources/0/params", message: "bad param" }],
    }));
    expect(out).toContain("bad param");
    expect(out).not.toContain("Press Test request");
  });
});

describe("Back from step 2 (W5)", () => {
  it("doesn't need a confirmation while the draft is as it started", () => {
    const d = web();
    expect(backNeedsConfirm(d, d)).toBe(false);
    expect(backNeedsConfirm(d, { ...d, nameTouched: !d.nameTouched })).toBe(false); // flags that aren't content
    expect(backNeedsConfirm(null, null)).toBe(false);
  });
  it("needs one once something changed, and again after a change back it doesn't", () => {
    const d = web();
    const changed = { ...d, url: "https://api.example.com/other" };
    expect(backNeedsConfirm(d, changed)).toBe(true);
    expect(backNeedsConfirm(d, { ...changed, url: d.url })).toBe(false);
    const r = reg();
    expect(backNeedsConfirm(r, { ...r, name: "renamed" })).toBe(true);
  });
  it("starts from the draft the step began with (a fresh pick resets the baseline)", () => {
    const first = web();
    const picked = web({ url: "https://other.example.com/" });
    expect(backNeedsConfirm(picked, picked)).toBe(false);
    expect(backNeedsConfirm(first, picked)).toBe(true);
  });
});

describe("limit reason on step 1 (W5)", () => {
  const full = (): WidgetDefinition => ({
    ...base(), dataSources: Array.from({ length: MAX_DATA_SOURCES }, (_, i) => ({ id: `s${i}`, http: { url: `https://e${i}.example.com/` } })),
  });
  const step1 = (d: WidgetDefinition) => html(createElement(SourceModal, { mode: { type: "add" }, def: d, sources: INFO, secrets: [], onChange: () => {}, onClose: () => {} }));
  it("says why nothing can be added and disables the choices", () => {
    const out = step1(full());
    expect(out).toContain("A widget can have up to 10 data sources. Remove one to add another.");
    expect(out.match(/class="kind-card"[^>]*disabled=""/g)?.length).toBe(5);
  });
  it("has no limit note below the maximum", () => {
    const out = step1(base());
    expect(out).not.toContain("Remove one to add another");
    expect(out).not.toContain('disabled=""');
  });
});
