// The List feature as the user meets it: the Add menu entry, the "Add a list" window, the "Show as list" shortcut in the
// data tree (and its keyboard route), and the Repeat call-to-action in the property panel.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { WidgetDefinition } from "@widgfred/schema";
import { RegisteredEditor } from "../src/editor/RegisteredEditor.tsx";
import { SourceModal } from "../src/editor/SourceModal.tsx";
import { ListModal } from "../src/editor/ListModal.tsx";
import { JsonTree } from "../src/editor/JsonTree.tsx";
import { Palette } from "../src/editor/LayerTree.tsx";
import { DATA_PALETTE, PALETTE, paletteFor } from "../src/editor/nodeSpec.ts";
import { PropertyPanel } from "../src/editor/PropertyPanel.tsx";
import { navigate, visibleRows } from "../src/lib/jsonTreeNav.ts";
import { flattenScope } from "../src/lib/scope.ts";

const html = (el: Parameters<typeof renderToString>[0]) => renderToString(el).replace(/<!-- -->/g, "");
const ROOT = ["families", "systemSmall", "root"];

describe("Add menu", () => {
  it("has a Data group with List, ahead of the others", () => {
    expect(DATA_PALETTE).toEqual([
      { type: "List", label: "List", group: "Data", hint: "Repeats a row for every item in a list from your data" },
    ]);
    // the node palette is unchanged: List is not a node type
    expect(PALETTE.some((p) => (p.type as string) === "List")).toBe(false);
    expect(paletteFor(true).some((p) => (p.type as string) === "List")).toBe(false);
  });
  const menu = (target: string) => html(createElement(Palette, {
    palette: paletteFor(false), dataPalette: DATA_PALETTE, target, onAdd: () => {}, onAddList: () => {}, close: () => {},
  }));
  it("shows the group first, with the hint, enabled when there is a target", () => {
    const out = menu("inside VStack");
    expect(out.indexOf("Data")).toBeGreaterThan(-1);
    expect(out.indexOf("Data")).toBeLessThan(out.indexOf("Layout"));
    expect(out).toContain('title="Repeats a row for every item in a list from your data"');
    expect(/<button[^>]*title="Repeats a row[^>]*>/.exec(out)![0]).not.toContain("disabled");
  });
  it("needs a target like the other entries", () => {
    expect(/<button[^>]*title="Repeats a row[^>]*>/.exec(menu(""))![0]).toContain("disabled");
  });
});

describe("ListModal", () => {
  const scope = {
    result: { data: { items: [
      { id: 1, title: "Alpha", author: "ann", score: 3 },
      { id: 2, title: "Beta", author: "bob", score: 5 },
      { id: 3, title: "Gamma", author: "cy", score: 8 },
      { id: 4, title: "Delta", author: "di", score: 9 },
    ] } },
  };
  const widgetDef = { families: { systemSmall: { root: { type: "VStack", children: [{ type: "Text", text: "x" }] } } }, dataSources: [{ id: "result" }] };
  const screenDef = { screens: { s: { root: { type: "ScrollView", children: [] } } }, dataSources: [{ id: "result" }] };
  const render = (props: Record<string, unknown> = {}) => html(createElement(ListModal, {
    def: widgetDef, anchor: ROOT, scope, baseFields: flattenScope(scope), onAdd: () => {}, onClose: () => {}, onOpenData: () => {}, ...props,
  } as any));

  it("is titled, and offers the lists in scope with their path and sample", () => {
    const out = render();
    expect(out).toContain("Add a list");
    expect(out).toContain("Which list?");
    expect(out).toContain("result.data.items");
    expect(out).toContain("4 items");
    expect(out).toContain('type="radio"');
  });
  it("sets the sensible defaults: first 5 for widgets, title/detail/value suggested, item", () => {
    const out = render({ initialItems: "result.data.items" });
    expect(out).toContain("How many to show");
    expect(out).toContain("Each row shows");
    expect(out).toContain("Call each one");
    expect(out).toMatch(/<input[^>]*value="5"/);
    expect(out).toMatch(/<select[^>]*aria-label="Title"/);
    expect(out).toMatch(/<option value="title" selected="">title/);
    expect(out).toMatch(/<option value="author" selected="">author/);
    expect(out).toMatch(/<option value="score" selected="">score/);
    expect(out).toMatch(/<input[^>]*aria-label="Item name"[^>]*value="item"/);
    expect(out).toContain("None");
    expect(out).toContain("widgets are small");
  });
  it("defaults to All in screens", () => {
    const out = render({ def: screenDef, anchor: ["screens", "s", "root"], initialItems: "result.data.items" });
    const radios = out.match(/<input[^>]*name="limit-mode"[^>]*>/g) ?? [];
    expect(radios.find((r) => r.includes('value="all"'))).toContain("checked");
    expect(radios.find((r) => r.includes('value="first"'))).not.toContain("checked");
  });
  it("sketches the first three items with the chosen fields", () => {
    const out = render({ initialItems: "result.data.items" });
    expect(out).toContain("Alpha");
    expect(out).toContain("Beta");
    expect(out).toContain("Gamma");
    expect(out).not.toContain("Delta");
    expect(out).toContain("ann");
  });
  it("calls each one item2 when an outer repeat already uses item", () => {
    const nested = {
      families: { systemSmall: { root: { type: "VStack", children: [{ type: "VStack", repeat: { items: "{{ result.data.items }}" }, children: [{ type: "Text", text: "x" }] }] } } },
      dataSources: [{ id: "result" }],
    };
    const s = { result: { data: { items: [{ title: "A", tags: [{ name: "t1" }] }] } } };
    const out = render({ def: nested, anchor: [...ROOT, "children", 0], scope: s, baseFields: flattenScope(s), initialItems: "item.tags" });
    expect(out).toMatch(/aria-label="Item name"[^>]*value="item2"/);
    expect(out).toContain("item.tags"); // the outer item's list is offered
  });
  it("explains what to do when there is no list, with a button to Data & settings", () => {
    const out = render({ scope: {}, baseFields: [] });
    expect(out).toContain("Data &amp; settings");
    expect(out).toContain("Add data source");
    expect(out).toContain("Test request");
    expect(out).toContain("Open Data &amp; settings");
  });
  it("blocks Add list until a list is chosen, and says why", () => {
    const out = render();
    expect(/<button[^>]*>Add list<\/button>/.exec(out)).toBeTruthy();
    expect(/<button[^>]*aria-disabled="true"[^>]*>Add list<\/button>/.test(out)).toBe(true);
    expect(out).toContain("Pick a list first.");
    expect(/<button[^>]*aria-disabled[^>]*>Add list<\/button>/.test(render({ initialItems: "result.data.items" }))).toBe(false);
  });
  it("lets an advanced user type the list, which opens that section", () => {
    const out = render({ initialItems: "result.data.items[0].tags" });
    expect(out).toContain("type your own");
    expect(out).toContain("result.data.items[0].tags");
  });
});

describe("Show as list in the data tree", () => {
  const value = { items: [{ title: "a", n: 1, parts: [{ p: 1 }] }, { title: "b", n: 2 }], tags: ["x", "y"], name: "n", nested: { more: [{ q: 1 }] } };
  const tree = (props: Record<string, unknown> = {}) => html(createElement(JsonTree, { value, rootPath: "res", openDepth: 3, onShowList: () => {}, ...props } as any));
  const buttons = (out: string) => out.match(/<button[^>]*class="jt-list-btn"[^>]*>/g) ?? [];

  it("adds the button to lists of objects only", () => {
    const out = tree();
    expect(buttons(out)).toHaveLength(2); // res.items and res.nested.more; not the list of strings, not a plain field,
    // and not res.items[0].parts: a list inside one item only exists per item (use it from a list inside the row)
    expect(out).not.toMatch(/data-show-list="res\.items\[0\]\.parts"/);
    expect(out).toContain("Show as list");
  });
  it("is absent without the callback", () => {
    expect(tree({ onShowList: undefined })).not.toContain("Show as list");
    expect(tree({ onShowList: undefined })).not.toContain("jt-list-btn");
  });
  it("keeps one tab stop: the button is out of the tab order and hidden from the accessibility tree", () => {
    const out = tree();
    for (const b of buttons(out)) {
      expect(b).toContain('tabindex="-1"');
      expect(b).toContain('aria-hidden="true"');
      expect(b).toContain('type="button"');
    }
    const stops = (out.match(/<div[^>]*role="treeitem"[^>]*>/g) ?? []).map((r) => /tabindex="(-?\d)"/.exec(r)?.[1]);
    expect(stops.filter((t) => t === "0")).toHaveLength(1);
  });
  it("announces the L shortcut on the rows that can use it", () => {
    const out = tree();
    const rows = out.match(/<div[^>]*role="treeitem"[^>]*>/g) ?? [];
    // In the accessible name (aria-description is not announced reliably everywhere).
    const described = rows.filter((r) => /aria-label="[^"]*Press L to show this list in your layout/.test(r));
    expect(described).toHaveLength(2);
    expect(rows.find((r) => r.includes('data-path="res.tags"'))).not.toContain("Press L");
  });
  it("works in a read-only (not copyable) tree too", () => {
    const out = tree({ copyable: false });
    expect(buttons(out)).toHaveLength(2);
    expect(out).toContain("Press L");
  });
  it("the L key asks to show the focused list, only on such a row and only when enabled", () => {
    const rows = visibleRows(value, "res", new Set(["res"]));
    expect(navigate(rows, "res.items", "l", true, true)).toEqual({ showList: true });
    expect(navigate(rows, "res.items", "L", false, true)).toEqual({ showList: true });
    expect(navigate(rows, "res.items", "l", true, false)).toEqual({});
    expect(navigate(rows, "res.tags", "l", true, true)).toEqual({});
    expect(navigate(rows, "res.name", "l", true, true)).toEqual({});
    expect(navigate(rows, "res.items", "ArrowDown", true, true)).toEqual({ focus: "res.tags" });
  });
});

describe("Repeat call-to-action in the property panel", () => {
  const panel = (node: Record<string, unknown>) => html(createElement(PropertyPanel, { node, path: [], scope: [], onSet: () => {} }));
  const column = { type: "VStack", children: [{ type: "Text", text: "x" }] };

  it.each(["VStack", "HStack", "ScrollView"])("%s without a repeat offers 'Repeat for each item in a list' near the top", (type) => {
    const out = panel({ ...column, type });
    expect(out).toContain("Repeat for each item in a list");
    expect(out.indexOf("Repeat for each item in a list")).toBeLessThan(out.indexOf("Layout"));
    expect(out.indexOf("Repeat for each item in a list")).toBeLessThan(out.indexOf("Content") === -1 ? Infinity : out.indexOf("Content"));
    expect(out).not.toContain("Repeats for each item in");
  });
  it("shows the summary at the top once a repeat is set", () => {
    const out = panel({ ...column, repeat: { items: "{{ result.data.items }}", limit: 5 } });
    expect(out).toContain("Repeats for each item in result.data.items (max 5)");
    expect(out.indexOf("Repeats for each item")).toBeLessThan(out.indexOf("Layout"));
    expect(out).not.toContain("Repeat for each item in a list");
    expect(out).toMatch(/<details[^>]*class="repeat-box is-set"[^>]*open/); // a set repeat opens ready to edit, as before
  });
  it("is not offered on things that can't repeat", () => {
    expect(panel({ type: "Text", text: "x" })).not.toContain("Repeat");
    expect(panel({ type: "ZStack", children: [] })).not.toContain("Repeat");
  });
});

describe("Show as list reaches the source windows (EditorPage → settings → source modal → editors)", () => {
  const INFO = [{ ref: "ds_news_top", title: "Top news", description: "Latest stories.", schema: {}, sample: { items: [{ title: "A", points: 2 }] } }];
  const def = (): WidgetDefinition => ({
    id: "wd_1", schemaVersion: 1, name: "n", families: { systemSmall: { root: { type: "VStack", children: [] } } },
    dataSources: [{ id: "news", ref: "ds_news_top", params: {} }], refresh: { mode: "push", minIntervalMinutes: 15, fallbackIntervalMinutes: 60 },
  });
  const modal = (mode: { type: "add" } | { type: "edit"; index: number }, onShowList?: () => void) =>
    html(createElement(SourceModal, { mode, def: def(), sources: INFO, secrets: [], onChange: () => {}, onClose: () => {}, onShowList }));

  it("a saved, unchanged registered source offers the button on its sample", () => {
    const out = modal({ type: "edit", index: 0 }, () => {});
    expect(out).toContain("Show as list");
    expect(out).not.toContain("Save your changes to show a list");
  });
  it("without the callback there is no button and no hint", () => {
    const out = modal({ type: "edit", index: 0 });
    expect(out).not.toContain("Show as list");
    expect(out).not.toContain("show a list from this data");
  });
  it("a source that isn't saved yet explains why not (the layout reads the saved source)", () => {
    // adding: step 2 of a registered source
    const out = html(createElement(RegisteredEditor, {
      draft: { kind: "registered", ref: "ds_news_top", name: "news", nameTouched: false, params: [] } as any,
      check: { name: null, url: null, transform: null, rows: {}, rowBlocker: null, blocker: null } as any,
      info: INFO[0], loading: false, onChange: () => {}, listHint: "Add the data source first.",
    }));
    expect(out).not.toContain("Show as list");
    expect(out).toContain("Add the data source first.");
  });
});
