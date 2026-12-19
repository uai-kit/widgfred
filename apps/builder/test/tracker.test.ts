// Habit tracker in the builder: the built-in list source (draft, editor, modal), the Check today action, the Heatmap
// (palette, properties, preview) and what the layer tree says about them.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import {
  ICONS, TRACKER_ITEM_ID, TRACKER_LIMITS, WidgetDefinitionSchema, AuthoredNodeSchema,
  type DataSourceRef, type Node, type TrackerSourceRef, type WidgetDefinition,
} from "@widgfred/schema";
import { describe, expect, it } from "vitest";
import { OnTapEditor } from "../src/editor/ActionEditors.tsx";
import { DefinitionSettings } from "../src/editor/DefinitionSettings.tsx";
import { LayerTree, Palette } from "../src/editor/LayerTree.tsx";
import { ListModal } from "../src/editor/ListModal.tsx";
import { NODE_ICONS } from "../src/editor/nodeIcons.ts";
import { DATA_PALETTE, PALETTE, blankDefinition, defaultNode, fieldsFor, paletteFor } from "../src/editor/nodeSpec.ts";
import { PropertyPanel } from "../src/editor/PropertyPanel.tsx";
import { KindPicker, SourceModal } from "../src/editor/SourceModal.tsx";
import { TrackerEditor } from "../src/editor/TrackerEditor.tsx";
import {
  repeatNamesByList, switchTap, trackerSources, withCheckList, checkSummary,
} from "../src/lib/check.ts";
import { listChoices } from "../src/lib/listNode.ts";
import { flattenScope } from "../src/lib/scope.ts";
import {
  addTrackerItem, checkDraft, draftFromSource, draftToSource, isDraftDirty, moveTrackerItem, newTrackerDraft, removeTrackerItem,
  setTrackerItem, slugId, type TrackerDraft,
} from "../src/lib/sourceDraft.ts";
import { nodeSummary } from "../src/lib/tree.ts";
import { HEATMAP_CELL, NodeView, heatmapGeometry } from "../src/preview/Renderer.tsx";

const html = (el: Parameters<typeof renderToString>[0]) => renderToString(el).replace(/<!-- -->/g, "");
const none = new Set<string>();

const HABITS: TrackerSourceRef = {
  id: "habits",
  tracker: {
    days: 100,
    items: [
      { id: "run", name: "Morning Run", note: "5 km before breakfast", icon: "check", color: "#34C759" },
      { id: "water", name: "Drink Water" },
    ],
  },
};

// ------------------------------------------------------------------------------------ the draft

describe("built-in list draft", () => {
  it("round-trips a source through a draft", () => {
    const d = draftFromSource(HABITS) as TrackerDraft;
    expect(d.kind).toBe("tracker");
    expect(d.name).toBe("habits");
    expect(d.items.map((r) => r.name)).toEqual(["Morning Run", "Drink Water"]);
    expect(draftToSource(d)).toEqual(HABITS);
    expect(isDraftDirty(d, draftFromSource(HABITS))).toBe(false);
  });
  it("leaves days out when it is empty, and keeps an explicit value", () => {
    const d = draftFromSource(HABITS) as TrackerDraft;
    expect((draftToSource({ ...d, days: "" }) as TrackerSourceRef).tracker.days).toBeUndefined();
    expect((draftToSource({ ...d, days: "168" }) as TrackerSourceRef).tracker.days).toBe(168);
  });
  it("starts as a new list with a free name and nothing to save yet", () => {
    const d = newTrackerDraft(new Set(["habits"]));
    expect(d.kind).toBe("tracker");
    expect(d.name).toBe("habits2");
    expect(d.days).toBe("");
    // a list that is only a blank row is a valid, empty list
    expect(checkDraft(d, none).blocker).toBeNull();
    expect(draftToSource(d)).toEqual({ id: "habits2", tracker: { items: [] } });
  });
  it("applies as a valid source in a valid definition", () => {
    const def: WidgetDefinition = { id: "wd_1", ...blankDefinition(), dataSources: [draftToSource(draftFromSource(HABITS))] };
    expect(WidgetDefinitionSchema.safeParse(def).success).toBe(true);
  });
  it("tells a source of each kind apart", () => {
    const http: DataSourceRef = { id: "w", http: { url: "https://a.example.com" } };
    expect(draftFromSource(http).kind).toBe("http");
    expect(draftFromSource({ id: "b", ref: "ds_x" }).kind).toBe("registered");
  });
});

describe("item ids", () => {
  it("slugs a name into an id the schema accepts", () => {
    expect(slugId("Morning Run", new Set())).toBe("morning-run");
    expect(slugId("  Read 20 pages! ", new Set())).toBe("read-20-pages");
    expect(slugId("Café au lait", new Set())).toBe("cafe-au-lait");
    expect(slugId("🏃", new Set())).toBe("item");
    expect(slugId("x".repeat(200), new Set())).toMatch(TRACKER_ITEM_ID);
  });
  it("is unique among the other items", () => {
    expect(slugId("Run", new Set(["run"]))).toBe("run-2");
    expect(slugId("Run", new Set(["run", "run-2"]))).toBe("run-3");
    expect(slugId("x".repeat(200), new Set([slugId("x".repeat(200), new Set())]))).toMatch(TRACKER_ITEM_ID);
  });
  it("gives each new item a unique id from its name", () => {
    let rows = addTrackerItem([]);
    rows = addTrackerItem(rows);
    rows = addTrackerItem(rows);
    for (const r of rows) rows = setTrackerItem(rows, r.rid, { name: "Run" });
    expect(rows.map((r) => r.id)).toEqual(["run", "run-2", "run-3"]);
    expect(new Set(rows.map((r) => r.id)).size).toBe(3);
  });
  it("keeps the id of a saved item when it is renamed", () => {
    const d = draftFromSource(HABITS) as TrackerDraft;
    const first = d.items[0]!;
    const renamed = setTrackerItem(d.items, first.rid, { name: "Evening Run" });
    expect(renamed[0]!.id).toBe("run");
    expect(draftToSource({ ...d, items: renamed })).toMatchObject({ tracker: { items: [{ id: "run", name: "Evening Run" }, { id: "water" }] } });
  });
  it("a new item does not take the id of a saved one, whatever it is called", () => {
    const d = draftFromSource(HABITS) as TrackerDraft;
    let rows = addTrackerItem(d.items);
    rows = setTrackerItem(rows, rows[2]!.rid, { name: "Morning Run" });
    expect(rows[2]!.id).toBe("morning-run");
    rows = setTrackerItem(rows, rows[2]!.rid, { name: "Run" });
    expect(rows[2]!.id).toBe("run-2");
  });
  it("saves only valid unique ids", () => {
    let rows = addTrackerItem([]);
    rows = addTrackerItem(rows);
    rows = setTrackerItem(rows, rows[0]!.rid, { name: "A b" });
    rows = setTrackerItem(rows, rows[1]!.rid, { name: "a-b" });
    const src = draftToSource({ ...newTrackerDraft(none), items: rows }) as TrackerSourceRef;
    const ids = src.tracker.items.map((i) => i.id);
    expect(ids).toEqual(["a-b", "a-b-2"]);
    expect(ids.every((id) => TRACKER_ITEM_ID.test(id))).toBe(true);
  });
});

describe("item rows", () => {
  const three = () => draftFromSource({ id: "l", tracker: { items: [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }] } }) as TrackerDraft;
  const names = (rows: TrackerDraft["items"]) => rows.map((r) => r.name).join("");
  it("moves up and down, and ignores moves past either end", () => {
    const d = three();
    expect(names(moveTrackerItem(d.items, d.items[2]!.rid, -1))).toBe("ACB");
    expect(names(moveTrackerItem(d.items, d.items[0]!.rid, 1))).toBe("BAC");
    expect(moveTrackerItem(d.items, d.items[0]!.rid, -1)).toBe(d.items);
    expect(moveTrackerItem(d.items, d.items[2]!.rid, 1)).toBe(d.items);
  });
  it("removes a row", () => {
    const d = three();
    expect(names(removeTrackerItem(d.items, d.items[1]!.rid))).toBe("AC");
  });
  it("adds at most 50 items", () => {
    let rows: TrackerDraft["items"] = [];
    for (let i = 0; i < 60; i++) rows = addTrackerItem(rows);
    expect(rows).toHaveLength(TRACKER_LIMITS.items);
  });
  it("reordering counts as a change", () => {
    const d = three();
    expect(isDraftDirty(d, { ...d, items: moveTrackerItem(d.items, d.items[0]!.rid, 1) })).toBe(true);
  });
  it("sets note, icon and color, and clears them again", () => {
    const d = three();
    const id = d.items[0]!.rid;
    let rows = setTrackerItem(d.items, id, { note: "n", icon: "star", color: "#FF0000" });
    const first = (items: TrackerDraft["items"]) => (draftToSource({ ...d, items }) as TrackerSourceRef).tracker.items[0];
    expect(first(rows)).toEqual({ id: "a", name: "A", note: "n", icon: "star", color: "#FF0000" });
    rows = setTrackerItem(rows, id, { note: "", icon: "", color: "" });
    expect(first(rows)).toEqual({ id: "a", name: "A" });
    expect(Object.keys((draftToSource({ ...d, items: rows }) as TrackerSourceRef).tracker.items[0]!)).toEqual(["id", "name"]);
  });
});

describe("built-in list validation", () => {
  const valid = () => draftFromSource(HABITS) as TrackerDraft;
  it("accepts a valid list", () => expect(checkDraft(valid(), none).blocker).toBeNull());
  it("needs a name that follows the usual rule", () => {
    expect(checkDraft({ ...valid(), name: "" }, none).blocker).toBe("Give this data source a name.");
    expect(checkDraft({ ...valid(), name: "my habits" }, none).name).toMatch(/letters, digits/);
    expect(checkDraft(valid(), new Set(["habits"])).blocker).toBe("You already have a data source called “habits”.");
  });
  it.each(["6", "372", "abc", "10.5", "-7"])("rejects %j as Days shown, in plain words", (days) => {
    const c = checkDraft({ ...valid(), days }, none);
    expect(c.days).toBe("“Days shown” must be a whole number from 7 to 371.");
    expect(c.blocker).toBe(c.days);
  });
  it.each(["7", "168", "371", ""])("accepts %j as Days shown", (days) => expect(checkDraft({ ...valid(), days }, none).days).toBeNull());
  it("asks for a name for an item that has other details", () => {
    let d = valid();
    d = { ...d, items: addTrackerItem(d.items) };
    const row = d.items[2]!;
    expect(checkDraft(d, none).blocker).toBeNull(); // blank rows are ignored
    d = { ...d, items: setTrackerItem(d.items, row.rid, { note: "just a note" }) };
    const c = checkDraft(d, none);
    expect(c.rows[row.rid]).toBe("Give this item a name.");
    expect(c.blocker).toBe("Fix item 3: Give this item a name.");
  });
  it("limits the lengths of names and notes", () => {
    const d = valid();
    const long = setTrackerItem(d.items, d.items[0]!.rid, { name: "x".repeat(81), note: "y".repeat(201) });
    const c = checkDraft({ ...d, items: long }, none);
    expect(c.rows[d.items[0]!.rid]).toMatch(/at most 80/);
    const noteOnly = setTrackerItem(d.items, d.items[0]!.rid, { note: "y".repeat(201) });
    expect(checkDraft({ ...d, items: noteOnly }, none).rows[d.items[0]!.rid]).toMatch(/at most 200/);
  });
  it("refuses more than 50 items", () => {
    const d = valid();
    const items = Array.from({ length: 51 }, (_, i) => ({ ...d.items[0]!, rid: `r${i}`, id: `i${i}`, locked: true, name: `Item ${i}` }));
    expect(checkDraft({ ...d, items }, none).blocker).toBe("A list can have up to 50 items. Remove some to continue.");
  });
});

// ------------------------------------------------------------------------------------ the editor

describe("TrackerEditor", () => {
  const draft = () => draftFromSource(HABITS) as TrackerDraft;
  const render = (d = draft(), taken = none) =>
    html(createElement(TrackerEditor, { draft: d, check: checkDraft(d, taken), onChange: () => {} }));

  it("shows the name, Days shown and one row per item with labelled fields", () => {
    const out = render();
    expect(out).toContain("Name used in bindings");
    expect(out).toContain('value="habits"');
    expect(out).toContain("Days shown");
    expect(out).toContain('value="100"');
    expect(out).toContain('aria-label="Item 1 name"');
    expect(out).toContain('value="Morning Run"');
    expect(out).toContain('value="5 km before breakfast"');
    expect(out).toContain('aria-label="Item 2 name"');
    expect(out).toContain('aria-label="Item 1 note"');
    expect(out).toContain('aria-label="Item 1 icon"');
    expect(out).toContain('aria-label="Item 1 color: ');
  });
  it("offers every known icon in the icon select", () => {
    const out = render();
    for (const i of ICONS) expect(out).toContain(`value="${i.name}"`);
    expect(out).toContain("No icon");
  });
  it("has item-specific Move up, Move down and Remove buttons", () => {
    const out = render();
    expect(out).toContain('aria-label="Move item 2 Drink Water up"');
    expect(out).toContain('aria-label="Move item 1 Morning Run down"');
    expect(out).toContain('aria-label="Remove item 1 Morning Run"');
    expect(out).toContain('aria-label="Remove item 2 Drink Water"');
    // nothing above the first or below the last
    expect(/<button[^>]*aria-label="Move item 1 Morning Run up"[^>]*>/.exec(out)![0]).toContain("disabled");
    expect(/<button[^>]*aria-label="Move item 2 Drink Water down"[^>]*>/.exec(out)![0]).toContain("disabled");
    expect(/<button[^>]*aria-label="Move item 1 Morning Run down"[^>]*>/.exec(out)![0]).not.toContain("disabled");
  });
  it("has an Add item button, and says when the list is full", () => {
    expect(render()).toContain("Add item");
    const d = draft();
    let rows = d.items;
    for (let i = 0; i < 60; i++) rows = addTrackerItem(rows);
    const full = render({ ...d, items: rows });
    expect(/<button[^>]*kv-add[^>]*>/.exec(full)![0]).toContain("disabled");
    expect(full).toContain("up to 50 items");
  });
  it("marks a problem on the field and says it in words", () => {
    const d = draft();
    const bad = { ...d, items: setTrackerItem(d.items, d.items[1]!.rid, { name: "", note: "x" }), days: "3" };
    const out = render(bad);
    expect(out).toContain("Give this item a name.");
    expect(out).toContain("“Days shown” must be a whole number from 7 to 371.");
    expect(out).toContain('aria-invalid="true"');
  });
  it("explains what a built-in list is", () => {
    expect(render()).toContain("check items off each day");
  });
});

describe("Add data source", () => {
  it("offers Built-in list as a third kind", () => {
    const out = html(createElement(KindPicker, {
      sources: [], onPickWeb: () => {}, onPickTracker: () => {}, onPickStore: () => {}, onPickRegistered: () => {},
    }));
    expect(out).toContain("Built-in list");
    expect(out).toContain("A list you type here, like habits. People check items off each day on their phone.");
    expect(out.indexOf("Web API")).toBeLessThan(out.indexOf("Built-in list"));
    expect(out.indexOf("Built-in list")).toBeLessThan(out.indexOf("Ready-made sources"));
  });
  it("disables the kind when the widget is at its limit", () => {
    const out = html(createElement(KindPicker, {
      sources: [], blockedReason: "Too many.", onPickWeb: () => {}, onPickTracker: () => {}, onPickStore: () => {}, onPickRegistered: () => {},
    }));
    expect(/<button[^>]*>(?:(?!<\/button>).)*Built-in list/s.exec(out)![0]).toContain("disabled");
  });
  it("opens an existing list in the tracker editor, titled by its name", () => {
    const def: WidgetDefinition = { id: "wd_1", ...blankDefinition(), dataSources: [HABITS] };
    const out = html(createElement(SourceModal, {
      mode: { type: "edit", index: 0 }, def, sources: [], secrets: [], onChange: () => {}, onClose: () => {},
    }));
    expect(out).toContain("Edit “habits”");
    expect(out).toContain("Days shown");
    expect(out).toContain('aria-label="Item 1 name"');
    expect(out).toContain("Nothing has changed yet.");
    expect(out).toContain("Delete");
  });
  it("shows the list in the sidebar with its item count", () => {
    const def = (items: number): WidgetDefinition => ({
      id: "wd_1", ...blankDefinition(),
      dataSources: [{ id: "habits", tracker: { items: Array.from({ length: items }, (_, i) => ({ id: `i${i}`, name: `Item ${i}` })) } }],
    });
    const render = (d: WidgetDefinition) => html(createElement(DefinitionSettings, { def: d, sources: [], onChange: () => {} }));
    expect(render(def(6))).toContain("Built-in list · 6 items");
    expect(render(def(1))).toContain("Built-in list · 1 item<");
    expect(render(def(0))).toContain("Built-in list · no items");
  });
});

describe("a built-in list in the List window", () => {
  // what POST /v1/builder/preview resolves a tracker to in sample mode
  const scope = {
    habits: {
      today: "2026-12-19",
      items: [
        { id: "run", name: "Morning Run", note: "", icon: "check", color: "#34C759", doneToday: true, streak: 3, total: 41,
          days: [{ date: "2026-07-06", done: false }, { date: "2026-07-07", done: true }] },
      ],
    },
  };
  it("offers habits.items, but not the days inside an item", () => {
    const paths = listChoices(flattenScope(scope)).map((c) => c.path);
    expect(paths).toContain("habits.items");
    expect(paths.some((p) => p.includes("days"))).toBe(false);
  });
  it("shows the item fields in the window", () => {
    const def = {
      families: { systemSmall: { root: { type: "VStack", children: [{ type: "Text", text: "x" }] } } },
      dataSources: [HABITS],
    };
    const out = html(createElement(ListModal, {
      def, anchor: ["families", "systemSmall", "root"], scope, baseFields: flattenScope(scope), onAdd: () => {}, onClose: () => {}, onOpenData: () => {},
    } as never));
    expect(out).toContain("habits.items");
    expect(out).toContain("1 item");
  });
});

// ----------------------------------------------------------------------------------------- Heatmap

describe("Heatmap in the builder", () => {
  it("is in the Add menu with the other content", () => {
    const entry = PALETTE.find((p) => p.type === "Heatmap");
    expect(entry).toMatchObject({ label: "Heatmap", group: "Content" });
    expect(paletteFor(false).some((p) => p.type === "Heatmap")).toBe(true);
    expect(paletteFor(true).some((p) => p.type === "Heatmap")).toBe(true);
    const out = html(createElement(Palette, {
      palette: paletteFor(false), dataPalette: DATA_PALETTE, target: "inside VStack", onAdd: () => {}, onAddList: () => {}, close: () => {},
    }));
    expect(out).toContain("Heatmap");
    expect(NODE_ICONS.Heatmap).toBeDefined();
  });
  it("starts as a valid 35-cell grid that fills its width", () => {
    const n = defaultNode("Heatmap") as unknown as Extract<Node, { type: "Heatmap" }>;
    expect(AuthoredNodeSchema.safeParse(n).success).toBe(true);
    expect(n.values).toHaveLength(35);
    expect(n.values.every((v) => v === 0 || v === 1)).toBe(true);
    expect(n.values.some((v) => v === 1) && n.values.some((v) => v === 0)).toBe(true);
    expect(n).toMatchObject({ rows: 7, color: "green", shape: "square", spacing: 2, frame: { maxWidth: "infinity", height: 60 } });
  });
  it("has property fields for values, rows, colors, shape and spacing", () => {
    const { content, style } = fieldsFor("Heatmap");
    const all = [...content, ...style];
    expect(all.map((f) => f.key)).toEqual(["values", "rows", "color", "emptyColor", "shape", "spacing"]);
    const by = (k: string) => all.find((f) => f.key === k)!;
    expect(by("values")).toMatchObject({ kind: "heatmapData", required: true });
    expect(by("rows")).toMatchObject({ kind: "number", min: 1, max: 14 });
    expect(by("spacing")).toMatchObject({ kind: "number", min: 0, max: 8 });
    expect(by("shape").options).toEqual(["square", "circle"]);
    expect(by("emptyColor").label).toBe("Empty color");
  });
  it("renders its form with plain-language labels", () => {
    const out = html(createElement(PropertyPanel, { node: defaultNode("Heatmap"), path: [], scope: [], onSet: () => {} }));
    for (const label of ["Values", "Rows", "Color", "Empty color", "Shape", "Spacing", "Squares", "Dots"]) expect(out).toContain(label);
    expect(out).toContain("[1,");
  });
  it("is named in the layer tree", () => {
    const def = { families: { systemSmall: { root: { type: "VStack", children: [defaultNode("Heatmap")] } } } };
    const root = ["families", "systemSmall", "root"];
    const out = html(createElement(LayerTree, {
      definition: def, rootPath: root, selected: root, onSelect: () => {}, onAdd: () => {}, onDelete: () => {}, onMove: () => {}, onDuplicate: () => {},
    }));
    expect(out).toContain("Heatmap");
  });
});

describe("Heatmap preview", () => {
  type HeatmapNode = Extract<Node, { type: "Heatmap" }>;
  const VALUES = [1, 0, 1, 1, 0, 0, 1, 1, 1, 0];
  const node = (patch: Partial<HeatmapNode> = {}): HeatmapNode => ({ type: "Heatmap", values: VALUES, rows: 3, color: "#34C759", spacing: 2, ...patch });
  const render = (n: HeatmapNode) => html(createElement(NodeView, { node: n, path: "/r", axis: "column" }));
  type Attrs = Record<string, string> & Record<"fill" | "fill-opacity" | "x" | "y" | "rx" | "viewBox" | "preserveAspectRatio" | "width" | "height" | "role", string>;
  const attrs = (tag: string) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1]!, m[2]!])) as Attrs;
  const cells = (out: string, tag: "rect" | "circle") => [...out.matchAll(new RegExp(`<${tag}\\b[^>]*>`, "g"))].map((m) => attrs(m[0]));

  it("computes the grid: columns by rows, filled column by column", () => {
    const g = heatmapGeometry(VALUES, 3, 2);
    expect(g.cols).toBe(4);
    expect(g.width).toBe(4 * (HEATMAP_CELL + 2) - 2);
    expect(g.height).toBe(3 * (HEATMAP_CELL + 2) - 2);
    expect(g.cells.map((c) => [c.col, c.row])).toEqual([[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [2, 0], [2, 1], [2, 2], [3, 0]]);
    expect(g.cells.map((c) => c.done)).toEqual(VALUES.map(Boolean));
    expect(g.cells[3]).toMatchObject({ x: HEATMAP_CELL + 2, y: 0 });
  });
  it("defaults to 7 rows and a partial last column", () => {
    const g = heatmapGeometry(Array.from({ length: 15 }, () => 1), undefined, 2);
    expect(g.rows).toBe(7);
    expect(g.cols).toBe(3);
    expect(g.cells[14]).toMatchObject({ col: 2, row: 0 });
  });
  it("renders one cell per value as an svg that fits its box", () => {
    const out = render(node());
    const svg = attrs(/<svg\b[^>]*>/.exec(out)![0]);
    expect(svg.viewBox).toBe("0 0 46 34");
    expect(svg.preserveAspectRatio).toBe("xMidYMid meet");
    expect(svg.width).toBe("100%");
    expect(svg.height).toBe("100%");
    expect(svg.role).toBe("img");
    expect(cells(out, "rect")).toHaveLength(10);
    expect(out).not.toContain("<circle");
  });
  it("places the cells column by column and fills the done ones", () => {
    const rects = cells(render(node()), "rect");
    // value 3 (0-based) is the first cell of the second column
    expect([rects[3]!.x, rects[3]!.y]).toEqual(["12", "0"]);
    expect([rects[1]!.x, rects[1]!.y]).toEqual(["0", "12"]);
    expect([rects[9]!.x, rects[9]!.y]).toEqual(["36", "0"]);
    rects.forEach((r, i) => {
      expect(r.fill.toLowerCase()).toBe("#34c759");
      expect(r["fill-opacity"]).toBe(VALUES[i] ? "1" : "0.15");
    });
  });
  it("uses a small corner radius for squares", () => {
    expect(Number(cells(render(node({ shape: "square" })), "rect")[0]!.rx)).toBeGreaterThan(0);
    expect(Number(cells(render(node({ shape: "square" })), "rect")[0]!.rx)).toBeLessThan(HEATMAP_CELL / 2);
  });
  it("draws circles for dots", () => {
    const out = render(node({ shape: "circle" }));
    const circles = cells(out, "circle");
    expect(circles).toHaveLength(10);
    expect(out).not.toContain("<rect");
    expect(circles[3]).toMatchObject({ cx: String(12 + HEATMAP_CELL / 2), cy: String(HEATMAP_CELL / 2), r: String(HEATMAP_CELL / 2) });
  });
  it("paints empty cells with emptyColor when there is one", () => {
    const rects = cells(render(node({ emptyColor: "#112233" })), "rect");
    expect(rects[1]!.fill.toLowerCase()).toBe("#112233");
    expect(rects[1]!["fill-opacity"]).toBe("1");
    expect(rects[0]!.fill.toLowerCase()).toBe("#34c759");
  });
  it("accepts true and false", () => {
    const rects = cells(render(node({ values: [true, false, true] })), "rect");
    expect(rects.map((r) => r["fill-opacity"])).toEqual(["1", "0.15", "1"]);
  });
  it("says how many days are done", () => {
    const label = (n: HeatmapNode) => /aria-label="([^"]*)"/.exec(/<svg\b[^>]*>/.exec(render(n))![0])![1];
    expect(label(node())).toBe("6 of 10 days done");
    expect(label(node({ values: Array.from({ length: 168 }, (_, i) => (i < 41 ? 1 : 0)) }))).toBe("41 of 168 days done");
    expect(label(node({ values: [1] }))).toBe("1 of 1 day done");
  });
  it("uses the gap in the viewBox and none when it is 0", () => {
    expect(/viewBox="([^"]*)"/.exec(render(node({ spacing: 0 })))![1]).toBe("0 0 40 30");
  });
  it("fills its frame like a chart: a flexible node", () => {
    const out = render(node({ frame: { maxWidth: "infinity", height: 60 } }));
    expect(out).toContain("height:60px");
    expect(out).toContain("flex:1 1 auto");
    expect(out).toContain("align-self:stretch");
    expect(out).toContain('data-type="Heatmap"');
  });
  it("shows a note instead of a grid when there is nothing to show", () => {
    for (const values of [[], undefined, "{{ nope }}"]) {
      const out = render(node({ values: values as never }));
      expect(out).toContain("No data");
      expect(out).not.toContain("<rect");
    }
  });
  it("does not crash on odd values", () => {
    expect(() => render(node({ rows: 0, spacing: -3, values: [1, "x", null, 2] as never }))).not.toThrow();
    expect(() => render(node({ rows: 99 }))).not.toThrow();
  });
  it("renders a node that carries a check with its state", () => {
    const out = html(createElement(NodeView, {
      node: { type: "Text", text: "Done", check: { list: "habits", item: "run", done: true } } as Node, path: "/r", axis: "column",
    }));
    expect(out).toContain('data-check-done="true"');
  });
});

// --------------------------------------------------------------------------- Check today (actions)

describe("Check today", () => {
  const DEF = {
    dataSources: [HABITS, { id: "news", http: { url: "https://a.example.com" } }],
    families: {
      systemMedium: {
        root: {
          type: "VStack", repeat: { items: "{{ habits.items }}", as: "habit" },
          children: [{ type: "Text", text: "x" }],
        },
      },
    },
  };
  const INSIDE = ["families", "systemMedium", "root", "children", 0];
  const ctx = (over: Partial<Parameters<typeof switchTap>[2]> = {}) => ({ screens: ["habits"], trackers: [HABITS], repeatAs: {}, ...over });

  it("finds the built-in lists of a definition", () => {
    expect(trackerSources(DEF)).toEqual([HABITS]);
    expect(trackerSources({})).toEqual([]);
    expect(trackerSources(undefined)).toEqual([]);
  });
  it("finds the name a surrounding repeat gives the items of a list", () => {
    expect(repeatNamesByList(DEF, INSIDE, [HABITS])).toEqual({ habits: "habit" });
    // the node's own repeat only applies to its children
    expect(repeatNamesByList(DEF, ["families", "systemMedium", "root"], [HABITS])).toEqual({});
    expect(repeatNamesByList(DEF, ["families", "systemMedium"], [HABITS])).toEqual({});
  });
  it("ignores repeats over something else, and inner names shadow outer ones", () => {
    const other = { ...DEF, families: { systemMedium: { root: { type: "VStack", repeat: { items: "{{ news.items }}" }, children: [{ type: "Text" }] } } } };
    expect(repeatNamesByList(other, INSIDE, [HABITS])).toEqual({});
    const shadow = {
      dataSources: DEF.dataSources,
      families: { systemMedium: { root: {
        type: "VStack", repeat: { items: "{{ habits.items }}", as: "it" },
        children: [{ type: "HStack", repeat: { items: "{{ news.items }}", as: "it" }, children: [{ type: "Text" }] }],
      } } },
    };
    expect(repeatNamesByList(shadow, ["families", "systemMedium", "root", "children", 0, "children", 0], [HABITS])).toEqual({});
    expect(repeatNamesByList(shadow, ["families", "systemMedium", "root", "children", 0], [HABITS])).toEqual({ habits: "it" });
  });
  it("uses the default name `item` when the repeat has none", () => {
    const def = { families: { s: { root: { type: "VStack", repeat: { items: "{{ habits.items }}" }, children: [{}] } } } };
    expect(repeatNamesByList(def, ["families", "s", "root", "children", 0], [HABITS])).toEqual({ habits: "item" });
  });

  it("switching to Check today sets check and removes open", () => {
    const next = switchTap("check", { open: { screen: "habits", params: { a: 1 } } }, ctx());
    expect("open" in next && next.open).toBeUndefined();
    expect(next.check).toEqual({ list: "habits", item: "run" });
    expect(Object.keys(next).sort()).toEqual(["change", "check", "open"]);
  });
  it("inside a repeat over the list, the item defaults to the item of the row", () => {
    expect(switchTap("check", {}, ctx({ repeatAs: { habits: "habit" } })).check).toEqual({ list: "habits", item: "{{ habit.id }}" });
  });
  it("switching to Open removes check, and Nothing removes both", () => {
    const toOpen = switchTap("open", { check: { list: "habits", item: "run" } }, ctx());
    expect(toOpen.open).toEqual({ screen: "habits" });
    expect("check" in toOpen && toOpen.check).toBeUndefined();
    expect(Object.keys(toOpen).sort()).toEqual(["change", "check", "open"]);
    const none = switchTap("nothing", { open: { screen: "a" }, check: { list: "habits", item: "run" } }, ctx());
    expect(none).toEqual({ open: undefined, check: undefined });
    expect(Object.keys(none).sort()).toEqual(["change", "check", "open"]);
  });
  it("keeps the open action it already has", () => {
    expect(switchTap("open", { open: { screen: "other", params: { a: 1 } } }, ctx()).open).toEqual({ screen: "other", params: { a: 1 } });
  });
  it("Check today with no list yet leaves things as they are", () => {
    expect(switchTap("check", { open: { screen: "a" } }, ctx({ trackers: [] }))).toEqual({});
  });
  it("changing the list picks a sensible item for the new list", () => {
    const other: TrackerSourceRef = { id: "chores", tracker: { items: [{ id: "dishes", name: "Dishes" }] } };
    const c = ctx({ trackers: [HABITS, other], repeatAs: { habits: "habit" } });
    expect(withCheckList({ list: "habits", item: "{{ habit.id }}" }, "chores", c)).toEqual({ list: "chores", item: "dishes" });
    expect(withCheckList({ list: "chores", item: "dishes" }, "habits", c)).toEqual({ list: "habits", item: "{{ habit.id }}" });
  });
  it("summarises a check in words", () => {
    expect(checkSummary({ list: "habits", item: "run" })).toBe("Checks today · habits");
  });
  it("shows up in the layer tree summary after a list, before the type", () => {
    expect(nodeSummary({ type: "HStack", check: { list: "habits", item: "run" } })).toBe("Checks today · habits");
    expect(nodeSummary({ type: "HStack", repeat: { items: "{{ habits.items }}" }, check: { list: "habits", item: "run" } })).toBe("List · habits.items");
    expect(nodeSummary({ type: "Text", text: "Hi", check: { list: "habits", item: "run" } })).toBe("Checks today · habits");
  });
  it("is flagged in the layer tree", () => {
    const def = { families: { systemSmall: { root: { type: "VStack", children: [{ type: "Text", text: "Hi", check: { list: "habits", item: "run" } }] } } } };
    const root = ["families", "systemSmall", "root"];
    const out = html(createElement(LayerTree, {
      definition: def, rootPath: root, selected: root, onSelect: () => {}, onAdd: () => {}, onDelete: () => {}, onMove: () => {}, onDuplicate: () => {},
    }));
    expect(out).toContain('aria-label="checks today"');
  });

  const editor = (props: Record<string, unknown>) =>
    html(createElement(OnTapEditor, { value: undefined, screens: ["habits"], scope: [], onChange: () => {}, onCheck: () => {}, ...props } as never));
  it("offers Nothing, Open a screen and Check today", () => {
    const out = editor({ trackers: [HABITS] });
    expect(out).toContain("When tapped");
    expect(out).toContain(">Nothing<");
    expect(out).toContain(">Open a screen<");
    expect(out).toContain(">Check today<");
    expect(/<option[^>]*value="check"[^>]*>/.exec(out)![0]).not.toContain("disabled");
  });
  it("points to Data & settings when there is no built-in list", () => {
    const out = editor({ trackers: [] });
    expect(/<option[^>]*value="check"[^>]*>/.exec(out)![0]).toContain("disabled");
    expect(out).toContain("Add a built-in list in Data &amp; settings first.");
  });
  it("shows the list and the item of a check, by name", () => {
    const out = editor({ check: { list: "habits", item: "water" }, trackers: [HABITS] });
    expect(/<option[^>]*value="check"[^>]*>/.exec(out)![0]).toContain("selected");
    expect(out).toContain('aria-label="List to check"');
    expect(out).toContain('aria-label="Item to check"');
    expect(out).toContain(">Drink Water<");
    expect(out).toContain(">Morning Run<");
    expect(/<option[^>]*value="water"[^>]*>/.exec(out)![0]).toContain("selected");
    expect(out).not.toContain("Screen to open");
  });
  it("calls the item of the surrounding row by that name, and stores {{ as.id }}", () => {
    const out = editor({ check: { list: "habits", item: "{{ habit.id }}" }, trackers: [HABITS], repeatAs: { habits: "habit" } });
    expect(out).toContain("The item of this row");
    expect(/<option[^>]*value="\{\{ habit.id \}\}"[^>]*>/.exec(out)![0]).toContain("selected");
    // a node outside a repeat has no such choice
    expect(editor({ check: { list: "habits", item: "run" }, trackers: [HABITS] })).not.toContain("The item of this row");
  });
  it("flags a list or item that no longer exists", () => {
    expect(editor({ check: { list: "gone", item: "run" }, trackers: [HABITS] })).toContain("gone (missing)");
    const out = editor({ check: { list: "habits", item: "nope" }, trackers: [HABITS] });
    expect(out).toContain("nope (missing)");
    expect(out).toContain("help-error");
  });
  it("shows the Open screen settings when the node opens a screen", () => {
    const out = editor({ value: { screen: "habits" }, trackers: [HABITS] });
    expect(out).toContain("Screen to open");
    expect(out).not.toContain("List to check");
  });
  it("says so when a node has both, which the schema does not allow", () => {
    const out = editor({ value: { screen: "habits" }, check: { list: "habits", item: "run" }, trackers: [HABITS] });
    expect(out).toContain("can’t both open a screen and check today");
  });
  it("is wired into the property panel from the definition", () => {
    const node = { type: "Text", text: "x", check: { list: "habits", item: "{{ habit.id }}" } };
    const out = html(createElement(PropertyPanel, { node, path: INSIDE, scope: [], def: DEF, screens: [], onSet: () => {} }));
    expect(out).toContain("On tap");
    expect(out).toContain("The item of this row");
    expect(out).toContain('aria-label="List to check"');
  });
  it("what the editor writes is a node the schema accepts", () => {
    const next = switchTap("check", { open: { screen: "a" } }, ctx({ repeatAs: { habits: "item" } }));
    const node = { type: "Text", text: "x", ...next };
    for (const k of Object.keys(node)) if ((node as Record<string, unknown>)[k] === undefined) delete (node as Record<string, unknown>)[k];
    expect(AuthoredNodeSchema.safeParse(node).success).toBe(true);
  });
});
