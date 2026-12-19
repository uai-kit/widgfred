// Built-in values in the builder: the data source editor (draft, validation, editor markup, modal), the "Change a value"
// tap action, how a `change` node shows up in the layer tree and the preview, and where store sources are Starter apps.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { AuthoredNodeSchema, STORE_LIMITS, WidgetDefinitionSchema, type Node, type StoreSourceRef, type WidgetDefinition } from "@widgfred/schema";
import { describe, expect, it } from "vitest";
import { OnTapEditor } from "../src/editor/ActionEditors.tsx";
import { DefinitionSettings } from "../src/editor/DefinitionSettings.tsx";
import { LayerTree } from "../src/editor/LayerTree.tsx";
import { blankDefinition } from "../src/editor/nodeSpec.ts";
import { PropertyPanel } from "../src/editor/PropertyPanel.tsx";
import { KindPicker, SourceModal } from "../src/editor/SourceModal.tsx";
import { StoreEditor } from "../src/editor/StoreEditor.tsx";
import {
  changeChoice, changeKinds, changeOptions, defaultChange, getChange, parseAmount, storeSources, withChangeChoice, withChangeItem, withChangeStore,
} from "../src/lib/change.ts";
import { repeatNamesByList, switchTap } from "../src/lib/check.ts";
import {
  addStoreItem, addStoreOption, checkDraft, draftFromSource, draftToSource, isDraftDirty, moveStoreItem, newStoreDraft, removeStoreItem,
  removeStoreOption, setStoreItem, setStoreOption, type StoreDraft,
} from "../src/lib/sourceDraft.ts";
import { nodeSummary } from "../src/lib/tree.ts";
import { NodeView, openActionOf } from "../src/preview/Renderer.tsx";
import { groupTemplates } from "../src/pages/WidgetsPage.tsx";

const html = (el: Parameters<typeof renderToString>[0]) => renderToString(el).replace(/<!-- -->/g, "");
const none = new Set<string>();

const WATER: StoreSourceRef = {
  id: "water",
  store: {
    days: 14,
    items: [
      { id: "glasses", name: "Glasses", note: "Eight a day", icon: "star", color: "#34C759", kind: "count", goal: 8, max: 20 },
      {
        id: "mood", name: "Mood", kind: "choice",
        options: [{ id: "good", label: "Good", color: "#34C759" }, { id: "bad", label: "Bad", icon: "star" }],
      },
      { id: "smoke", name: "Days since smoking", kind: "date", date: "2026-01-01" },
    ],
  },
};

// ------------------------------------------------------------------------------------ the draft

describe("built-in values draft", () => {
  it("round-trips a source through a draft", () => {
    const d = draftFromSource(WATER) as StoreDraft;
    expect(d.kind).toBe("store");
    expect(d.name).toBe("water");
    expect(d.items.map((r) => [r.name, r.kind])).toEqual([["Glasses", "count"], ["Mood", "choice"], ["Days since smoking", "date"]]);
    expect(draftToSource(d)).toEqual(WATER);
    expect(isDraftDirty(d, draftFromSource(WATER))).toBe(false);
  });
  it("leaves days out when it is empty, and keeps an explicit value", () => {
    const d = draftFromSource(WATER) as StoreDraft;
    expect((draftToSource({ ...d, days: "" }) as StoreSourceRef).store.days).toBeUndefined();
    expect((draftToSource({ ...d, days: "35" }) as StoreSourceRef).store.days).toBe(35);
  });
  it("starts as a new store with a free name and one blank row that is not saved", () => {
    const d = newStoreDraft(new Set(["values"]));
    expect(d.kind).toBe("store");
    expect(d.name).toBe("values2");
    expect(d.items).toHaveLength(1);
    expect(checkDraft(d, none).blocker).toBeNull();
    expect(draftToSource(d)).toEqual({ id: "values2", store: { items: [] } });
  });
  it("applies as a valid source in a valid definition", () => {
    const def: WidgetDefinition = { id: "wd_1", ...blankDefinition(), dataSources: [draftToSource(draftFromSource(WATER))] };
    expect(WidgetDefinitionSchema.safeParse(def).success).toBe(true);
  });
  it("saves only what fits the kind of each item", () => {
    const d = draftFromSource(WATER) as StoreDraft;
    // a count that used to be a choice does not keep its options, a choice does not keep a goal
    let rows = setStoreItem(d.items, d.items[1]!.rid, { kind: "count", goal: "3" });
    rows = setStoreItem(rows, rows[0]!.rid, { kind: "choice" });
    const out = (draftToSource({ ...d, items: rows }) as StoreSourceRef).store.items;
    expect(out[1]).toEqual({ id: "mood", name: "Mood", kind: "count", goal: 3 });
    expect(out[0]!.kind).toBe("choice");
    expect(out[0]).not.toHaveProperty("goal");
    expect(out[0]).not.toHaveProperty("max");
  });
});

describe("built-in values items", () => {
  const three = () => draftFromSource({
    id: "v", store: { items: [{ id: "a", name: "A", kind: "count" }, { id: "b", name: "B", kind: "count" }, { id: "c", name: "C", kind: "count" }] },
  }) as StoreDraft;
  const names = (rows: StoreDraft["items"]) => rows.map((r) => r.name).join("");

  it("adds at most 50 items, removes and reorders", () => {
    let rows: StoreDraft["items"] = [];
    for (let i = 0; i < 60; i++) rows = addStoreItem(rows);
    expect(rows).toHaveLength(STORE_LIMITS.items);
    const d = three();
    expect(names(moveStoreItem(d.items, d.items[2]!.rid, -1))).toBe("ACB");
    expect(names(moveStoreItem(d.items, d.items[0]!.rid, 1))).toBe("BAC");
    expect(moveStoreItem(d.items, d.items[0]!.rid, -1)).toBe(d.items);
    expect(names(removeStoreItem(d.items, d.items[1]!.rid))).toBe("AC");
    expect(isDraftDirty(d, { ...d, items: moveStoreItem(d.items, d.items[0]!.rid, 1) })).toBe(true);
  });
  it("makes unique ids from names, and keeps the id of a saved item when it is renamed", () => {
    let rows = addStoreItem(addStoreItem([]));
    for (const r of rows) rows = setStoreItem(rows, r.rid, { name: "Glasses" });
    expect(rows.map((r) => r.id)).toEqual(["glasses", "glasses-2"]);
    const d = draftFromSource(WATER) as StoreDraft;
    const renamed = setStoreItem(d.items, d.items[0]!.rid, { name: "Cups" });
    expect(renamed[0]!.id).toBe("glasses");
  });
  it("a new item starts as a count; switching to a choice offers two empty options", () => {
    const rows = addStoreItem([]);
    expect(rows[0]!.kind).toBe("count");
    const choice = setStoreItem(rows, rows[0]!.rid, { kind: "choice" });
    expect(choice[0]!.options).toHaveLength(2);
    expect(setStoreItem(choice, choice[0]!.rid, { kind: "date" })[0]!.kind).toBe("date");
  });
  it("adds, edits and removes options, with ids from their labels", () => {
    const d = draftFromSource(WATER) as StoreDraft;
    const mood = d.items[1]!;
    let rows = addStoreOption(d.items, mood.rid);
    const added = rows[1]!.options[2]!;
    rows = setStoreOption(rows, mood.rid, added.rid, { label: "Good", icon: "star", color: "#FF0000" });
    expect(rows[1]!.options[2]!.id).toBe("good-2");
    rows = setStoreOption(rows, mood.rid, mood.options[0]!.rid, { label: "Great" });
    expect(rows[1]!.options[0]!.id).toBe("good"); // saved ids stay
    rows = removeStoreOption(rows, mood.rid, mood.options[1]!.rid);
    expect(rows[1]!.options.map((o) => o.label)).toEqual(["Great", "Good"]);
    const src = (draftToSource({ ...d, items: rows }) as StoreSourceRef).store.items[1]!;
    expect(src).toMatchObject({ options: [{ id: "good", label: "Great" }, { id: "good-2", label: "Good", icon: "star", color: "#FF0000" }] });
  });
  it("adds at most 10 options", () => {
    const d = draftFromSource(WATER) as StoreDraft;
    let rows = d.items;
    for (let i = 0; i < 20; i++) rows = addStoreOption(rows, d.items[1]!.rid);
    expect(rows[1]!.options).toHaveLength(STORE_LIMITS.maxOptions);
  });
});

describe("built-in values validation", () => {
  const valid = () => draftFromSource(WATER) as StoreDraft;
  const mood = (d: StoreDraft) => d.items[1]!;
  it("accepts a valid store", () => expect(checkDraft(valid(), none).blocker).toBeNull());
  it("needs a name that follows the usual rule", () => {
    expect(checkDraft({ ...valid(), name: "" }, none).blocker).toBe("Give this data source a name.");
    expect(checkDraft(valid(), new Set(["water"])).blocker).toBe("You already have a data source called “water”.");
  });
  it.each(["6", "372", "abc", "10.5"])("rejects %j as Days shown, in plain words", (days) => {
    const c = checkDraft({ ...valid(), days }, none);
    expect(c.days).toBe("“Days shown” must be a whole number from 7 to 371.");
    expect(c.blocker).toBe(c.days);
  });
  it("asks for a name for an item that has other details", () => {
    let d = valid();
    d = { ...d, items: addStoreItem(d.items) };
    const row = d.items[3]!;
    expect(checkDraft(d, none).blocker).toBeNull();
    d = { ...d, items: setStoreItem(d.items, row.rid, { note: "just a note" }) };
    const c = checkDraft(d, none);
    expect(c.rows[row.rid]).toBe("Give this item a name.");
    expect(c.blocker).toBe("Fix item 4: Give this item a name.");
  });
  it.each(["0", "-1", "2.5", "abc"])("rejects %j as a goal or highest value", (v) => {
    const d = valid();
    const g = checkDraft({ ...d, items: setStoreItem(d.items, d.items[0]!.rid, { goal: v }) }, none);
    expect(g.rows[d.items[0]!.rid]).toBe("“Goal” must be a whole number, 1 or more.");
    const m = checkDraft({ ...d, items: setStoreItem(d.items, d.items[0]!.rid, { max: v }) }, none);
    expect(m.rows[d.items[0]!.rid]).toBe("“Highest value” must be a whole number, 1 or more.");
  });
  it("accepts an empty goal and highest value", () => {
    const d = valid();
    expect(checkDraft({ ...d, items: setStoreItem(d.items, d.items[0]!.rid, { goal: "", max: "" }) }, none).blocker).toBeNull();
  });
  it.each(["2026-13-01", "2026-02-30", "tomorrow", "26-1-1"])("rejects %j as a date", (date) => {
    const d = valid();
    const c = checkDraft({ ...d, items: setStoreItem(d.items, d.items[2]!.rid, { date }) }, none);
    expect(c.rows[d.items[2]!.rid]).toBe("“Date” must be a real day, like 2026-12-19.");
  });
  it("accepts an empty date", () => {
    const d = valid();
    expect(checkDraft({ ...d, items: setStoreItem(d.items, d.items[2]!.rid, { date: "" }) }, none).blocker).toBeNull();
  });
  it("needs 2 to 10 named options for a choice", () => {
    const d = valid();
    const one = removeStoreOption(d.items, mood(d).rid, mood(d).options[0]!.rid);
    expect(checkDraft({ ...d, items: one }, none).rows[mood(d).rid]).toBe("A choice needs at least 2 options.");
    const blank = addStoreOption(d.items, mood(d).rid);
    expect(checkDraft({ ...d, items: blank }, none).blocker).toBeNull(); // an empty option row is ignored
    const unnamed = setStoreOption(blank, mood(d).rid, blank[1]!.options[2]!.rid, { color: "#FF0000" });
    expect(checkDraft({ ...d, items: unnamed }, none).rows[mood(d).rid]).toBe("Give every option a name.");
    const long = setStoreOption(d.items, mood(d).rid, mood(d).options[0]!.rid, { label: "x".repeat(41) });
    expect(checkDraft({ ...d, items: long }, none).rows[mood(d).rid]).toMatch(/at most 40/);
  });
  it("limits the lengths of names and notes, and the number of items", () => {
    const d = valid();
    const long = setStoreItem(d.items, d.items[0]!.rid, { name: "x".repeat(81) });
    expect(checkDraft({ ...d, items: long }, none).rows[d.items[0]!.rid]).toMatch(/at most 80/);
    const note = setStoreItem(d.items, d.items[0]!.rid, { note: "y".repeat(201) });
    expect(checkDraft({ ...d, items: note }, none).rows[d.items[0]!.rid]).toMatch(/at most 200/);
    const items = Array.from({ length: 51 }, (_, i) => ({ ...d.items[0]!, rid: `r${i}`, id: `i${i}`, locked: true, name: `Item ${i}` }));
    expect(checkDraft({ ...d, items }, none).blocker).toBe("Built-in values can have up to 50 items. Remove some to continue.");
  });
});

// ------------------------------------------------------------------------------------ the editor

describe("StoreEditor", () => {
  const draft = () => draftFromSource(WATER) as StoreDraft;
  const render = (d = draft()) => html(createElement(StoreEditor, { draft: d, check: checkDraft(d, none), onChange: () => {} }));

  it("explains what built-in values are, and has the name and Days shown fields", () => {
    const out = render();
    expect(out).toContain("Built-in values");
    expect(out).toContain("A counter, a choice or a date you keep here");
    expect(out).toContain("Name used in bindings");
    expect(out).toContain('value="water"');
    expect(out).toContain("Days shown");
    expect(out).toContain('value="14"');
  });
  it("labels every field of an item", () => {
    const out = render();
    for (const label of ["name", "kind", "note", "icon", "color: "]) expect(out).toContain(`aria-label="Item 1 ${label}`);
    expect(out).toContain('value="Glasses"');
    expect(out).toContain('value="Eight a day"');
    expect(out).toContain('aria-label="Item 2 name"');
  });
  it("offers the three kinds in plain words", () => {
    const out = render();
    expect(out).toContain(">Number you add to<");
    expect(out).toContain(">One choice a day<");
    expect(out).toContain(">A date<");
  });
  it("shows goal and highest value for a count, and nothing of the other kinds", () => {
    const out = render();
    expect(out).toContain('aria-label="Item 1 goal"');
    expect(out).toContain('aria-label="Item 1 highest value"');
    expect(out).not.toContain('aria-label="Item 2 goal"');
    expect(out).not.toContain('aria-label="Item 1 date"');
  });
  it("shows the option list for a choice with labelled, removable options", () => {
    const out = render();
    expect(out).toContain('aria-label="Item 2 option 1 name"');
    expect(out).toContain('value="Good"');
    expect(out).toContain('aria-label="Item 2 option 2 icon"');
    expect(out).toContain('aria-label="Item 2 option 1 color: ');
    expect(out).toContain('aria-label="Remove item 2 option 1 Good"');
    expect(out).toContain("Add an option to item 2");
  });
  it("shows an optional date for a date item", () => {
    const out = render();
    expect(out).toContain('aria-label="Item 3 date"');
    expect(out).toContain('value="2026-01-01"');
  });
  it("has item-specific Move up, Move down and Remove buttons, and an Add item button", () => {
    const out = render();
    expect(out).toContain('aria-label="Move item 2 Mood up"');
    expect(out).toContain('aria-label="Move item 1 Glasses down"');
    expect(out).toContain('aria-label="Remove item 3 Days since smoking"');
    expect(/<button[^>]*aria-label="Move item 1 Glasses up"[^>]*>/.exec(out)![0]).toContain("disabled");
    expect(/<button[^>]*aria-label="Move item 3 Days since smoking down"[^>]*>/.exec(out)![0]).toContain("disabled");
    expect(out).toContain("Add item");
  });
  it("says when it is full", () => {
    const d = draft();
    let rows = d.items;
    for (let i = 0; i < 60; i++) rows = addStoreItem(rows);
    const out = render({ ...d, items: rows });
    expect(/<button[^>]*kv-add[^>]*>/.exec(out)![0]).toContain("disabled");
    expect(out).toContain("up to 50 items");
  });
  it("marks a problem on the field and says it in words", () => {
    const d = draft();
    const bad = { ...d, items: setStoreItem(d.items, d.items[0]!.rid, { goal: "0" }), days: "3" };
    const out = render(bad);
    expect(out).toContain("“Goal” must be a whole number, 1 or more.");
    expect(out).toContain("“Days shown” must be a whole number from 7 to 371.");
    expect(out).toContain('aria-invalid="true"');
  });
});

describe("Add data source: Built-in values", () => {
  const noop = { sources: [], onPickWeb: () => {}, onPickTracker: () => {}, onPickStore: () => {}, onPickRegistered: () => {} };
  it("is offered as a kind, between Built-in list and the ready-made sources", () => {
    const out = html(createElement(KindPicker, noop));
    expect(out).toContain("Built-in values");
    expect(out).toContain("Numbers, choices and dates you type here, like a counter, a mood or a countdown.");
    expect(out.indexOf("Built-in list")).toBeLessThan(out.indexOf("Built-in values"));
    expect(out.indexOf("Built-in values")).toBeLessThan(out.indexOf("Ready-made sources"));
  });
  it("is disabled when the widget is at its limit", () => {
    const out = html(createElement(KindPicker, { ...noop, blockedReason: "Too many." }));
    expect(/<button[^>]*>(?:(?!<\/button>).)*Built-in values/s.exec(out)![0]).toContain("disabled");
  });
  it("opens an existing store in the store editor", () => {
    const def: WidgetDefinition = { id: "wd_1", ...blankDefinition(), dataSources: [WATER] };
    const out = html(createElement(SourceModal, {
      mode: { type: "edit", index: 0 }, def, sources: [], secrets: [], onChange: () => {}, onClose: () => {},
    }));
    expect(out).toContain("Edit “water”");
    expect(out).toContain('aria-label="Item 1 kind"');
    expect(out).toContain("Nothing has changed yet.");
  });
  it("shows the store in the sidebar with its item count", () => {
    const def = (items: number): WidgetDefinition => ({
      id: "wd_1", ...blankDefinition(),
      dataSources: [{ id: "water", store: { items: Array.from({ length: items }, (_, i) => ({ id: `i${i}`, name: `Item ${i}`, kind: "count" as const })) } }],
    });
    const render = (d: WidgetDefinition) => html(createElement(DefinitionSettings, { def: d, sources: [], onChange: () => {} }));
    expect(render(def(3))).toContain("Built-in values · 3 items");
    expect(render(def(1))).toContain("Built-in values · 1 item<");
    expect(render(def(0))).toContain("Built-in values · no items");
    // not looked up as a ready-made source
    expect(render(def(3))).not.toContain("not found");
  });
  it("store templates are Starter apps", () => {
    const base = blankDefinition();
    const store: WidgetDefinition = { id: "tpl_water", ...base, dataSources: [WATER] };
    const registered: WidgetDefinition = { id: "tpl_b", ...base, dataSources: [{ id: "b", ref: "ds_x" }] };
    const g = groupTemplates([store, registered]);
    expect(g.starter).toEqual([store]);
    expect(g.business).toEqual([registered]);
  });
});

// ------------------------------------------------------------------------------- Change a value

describe("Change a value (logic)", () => {
  const DEF = {
    dataSources: [WATER, { id: "news", http: { url: "https://a.example.com" } }],
    families: {
      systemMedium: {
        root: { type: "VStack", repeat: { items: "{{ water.items }}", as: "v" }, children: [{ type: "Text", text: "x" }] },
      },
    },
  };
  const INSIDE = ["families", "systemMedium", "root", "children", 0];
  const ctx = (over = {}) => ({ screens: ["a"], trackers: [], stores: [WATER], repeatAs: {}, ...over });
  const valid = (patch: Record<string, unknown>) => AuthoredNodeSchema.safeParse({ type: "Text", text: "x", ...patch }).success;

  it("finds the built-in values of a definition", () => {
    expect(storeSources(DEF)).toEqual([WATER]);
    expect(storeSources({})).toEqual([]);
    expect(storeSources(undefined)).toEqual([]);
  });
  it("finds the name a surrounding repeat gives the items of a store", () => {
    expect(repeatNamesByList(DEF, INSIDE, [WATER])).toEqual({ water: "v" });
  });
  it("reads an authored change, with a clear (set: null) kept apart from no set", () => {
    expect(getChange({ change: { store: "water", item: "glasses", add: 1 } })).toEqual({ store: "water", item: "glasses", add: 1 });
    expect(getChange({ change: { store: "water", item: "mood", set: null } })).toEqual({ store: "water", item: "mood", set: null });
    expect(getChange({ change: { store: "water", item: "smoke", today: true } })).toEqual({ store: "water", item: "smoke", today: true });
    expect(getChange({ change: { store: "water" } })).toBeUndefined();
    expect(getChange({})).toBeUndefined();
  });
  it("starts a new change on the first item with an operation that fits it", () => {
    expect(defaultChange(WATER, {})).toEqual({ store: "water", item: "glasses", add: 1 });
    expect(defaultChange({ ...WATER, store: { items: WATER.store.items.slice(1) } }, {})).toEqual({ store: "water", item: "mood", set: "good" });
    expect(defaultChange({ ...WATER, store: { items: WATER.store.items.slice(2) } }, {})).toEqual({ store: "water", item: "smoke", today: true });
    expect(defaultChange(WATER, { water: "v" })).toEqual({ store: "water", item: "{{ v.id }}", add: 1 });
  });
  it("reads an operation as a choice and writes it back", () => {
    expect(changeChoice({ store: "w", item: "i", add: 2 })).toEqual({ op: "add", amount: 2, option: "" });
    expect(changeChoice({ store: "w", item: "i", add: -3 })).toEqual({ op: "remove", amount: 3, option: "" });
    expect(changeChoice({ store: "w", item: "i", set: "good" })).toEqual({ op: "log", amount: 1, option: "good" });
    expect(changeChoice({ store: "w", item: "i", set: null })).toEqual({ op: "clear", amount: 1, option: "" });
    expect(changeChoice({ store: "w", item: "i", today: true })).toEqual({ op: "today", amount: 1, option: "" });
    const base = { store: "water", item: "glasses" };
    expect(withChangeChoice(base, "add", 2)).toEqual({ ...base, add: 2 });
    expect(withChangeChoice(base, "remove", 3)).toEqual({ ...base, add: -3 });
    expect(withChangeChoice(base, "add", 0)).toEqual({ ...base, add: 1 });
    expect(withChangeChoice(base, "add", 2.7)).toEqual({ ...base, add: 2 });
    expect(withChangeChoice(base, "log", "good")).toEqual({ ...base, set: "good" });
    expect(withChangeChoice(base, "clear")).toEqual({ ...base, set: null });
    expect(withChangeChoice(base, "today")).toEqual({ ...base, today: true });
    expect(Object.keys(withChangeChoice({ ...base, add: 1 }, "today"))).toEqual(["store", "item", "today"]);
  });
  it("knows which kinds an item can be", () => {
    expect(changeKinds(WATER, "glasses")).toEqual(["count"]);
    expect(changeKinds(WATER, "mood")).toEqual(["choice"]);
    // a bound item can be any item of the store; an unknown store allows everything
    expect(changeKinds(WATER, "{{ v.id }}")).toEqual(["count", "choice", "date"]);
    expect(changeKinds(undefined, "x")).toEqual(["count", "choice", "date"]);
    expect(changeOptions(WATER, "mood").map((o) => o.id)).toEqual(["good", "bad"]);
    expect(changeOptions(WATER, "glasses")).toEqual([]);
  });
  it("picking another item keeps an operation that still fits, else picks one that does", () => {
    const add = { store: "water", item: "glasses", add: 1 };
    expect(withChangeItem(add, "{{ v.id }}", WATER)).toEqual({ store: "water", item: "{{ v.id }}", add: 1 });
    expect(withChangeItem(add, "mood", WATER)).toEqual({ store: "water", item: "mood", set: "good" });
    expect(withChangeItem(add, "smoke", WATER)).toEqual({ store: "water", item: "smoke", today: true });
    const log = { store: "water", item: "mood", set: "bad" };
    expect(withChangeItem(log, "glasses", WATER)).toEqual({ store: "water", item: "glasses", add: 1 });
    expect(withChangeItem({ store: "water", item: "mood", set: null }, "smoke", WATER)).toEqual({ store: "water", item: "smoke", set: null });
  });
  it("picking another store picks an item of it", () => {
    const other: StoreSourceRef = { id: "chores", store: { items: [{ id: "dishes", name: "Dishes", kind: "count" }] } };
    const c = ctx({ stores: [WATER, other], repeatAs: { water: "v" } });
    expect(withChangeStore({ store: "chores", item: "dishes", add: 1 }, "water", c)).toEqual({ store: "water", item: "{{ v.id }}", add: 1 });
    expect(withChangeStore({ store: "water", item: "glasses", add: 1 }, "chores", c)).toEqual({ store: "chores", item: "dishes", add: 1 });
  });

  it("switching to Change a value sets change and removes open and check", () => {
    const next = switchTap("change", { open: { screen: "a" }, check: { list: "habits", item: "run" } }, ctx());
    expect(next.change).toEqual({ store: "water", item: "glasses", add: 1 });
    expect(next.open).toBeUndefined();
    expect(next.check).toBeUndefined();
    expect(Object.keys(next).sort()).toEqual(["change", "check", "open"]);
    expect(valid({ ...next })).toBe(true);
  });
  it("keeps the change it already has", () => {
    expect(switchTap("change", { change: { store: "water", item: "mood", set: null } }, ctx()).change).toEqual({ store: "water", item: "mood", set: null });
  });
  it("Open, Check today and Nothing remove the change: a node has one tap action", () => {
    const node = { change: { store: "water", item: "glasses", add: 1 } };
    const c = ctx({ trackers: [{ id: "habits", tracker: { items: [{ id: "run", name: "Run" }] } }] });
    for (const mode of ["open", "check", "nothing"] as const) {
      const next = switchTap(mode, node, c);
      expect(Object.keys(next).sort()).toEqual(["change", "check", "open"]);
      expect(next.change).toBeUndefined();
    }
  });
  it("Change a value with no built-in values leaves things as they are", () => {
    expect(switchTap("change", { open: { screen: "a" } }, ctx({ stores: [] }))).toEqual({});
    expect(switchTap("change", { open: { screen: "a" } }, { screens: ["a"], trackers: [], repeatAs: {} })).toEqual({});
  });
  it("every operation the editor writes is a node the schema accepts", () => {
    const base = { store: "water" };
    expect(valid({ change: { ...base, item: "glasses", add: -2 } })).toBe(true);
    expect(valid({ change: { ...base, item: "mood", set: "good" } })).toBe(true);
    expect(valid({ change: { ...base, item: "mood", set: null } })).toBe(true);
    expect(valid({ change: { ...base, item: "smoke", today: true } })).toBe(true);
    expect(valid({ change: { ...base, item: "{{ v.id }}", add: 1 } })).toBe(true);
  });
  it("is named in the layer tree and flagged there", () => {
    const change = { store: "water", item: "glasses", add: 1 };
    expect(nodeSummary({ type: "Text", text: "+", change })).toBe("Changes a value · water");
    const def = { families: { systemSmall: { root: { type: "VStack", children: [{ type: "Text", text: "+", change }] } } } };
    const root = ["families", "systemSmall", "root"];
    const out = html(createElement(LayerTree, {
      definition: def, rootPath: root, selected: root, onSelect: () => {}, onAdd: () => {}, onDelete: () => {}, onMove: () => {}, onDuplicate: () => {},
    }));
    expect(out).toContain('aria-label="changes a value"');
  });
});

describe("Change a value (editor)", () => {
  const editor = (props: Record<string, unknown>) =>
    html(createElement(OnTapEditor, { value: undefined, screens: ["a"], scope: [], onChange: () => {}, onCheck: () => {}, onChangeValue: () => {}, ...props } as never));
  const option = (out: string, value: string) => [...out.matchAll(/<option[^>]*>/g)].map((m) => m[0]).find((o) => o.includes(`value="${value}"`));

  it("offers Change a value next to the other actions", () => {
    const out = editor({ stores: [WATER] });
    expect(out).toContain(">Change a value<");
    expect(option(out, "change")).not.toContain("disabled");
  });
  it("points to Data & settings when there are no built-in values", () => {
    const out = editor({ stores: [] });
    expect(option(out, "change")).toContain("disabled");
    expect(out).toContain("Add built-in values in Data &amp; settings first.");
  });
  it("shows the values, the item and what to do, with labels", () => {
    const out = editor({ change: { store: "water", item: "glasses", add: 2 }, stores: [WATER] });
    expect(option(out, "change")).toContain("selected");
    for (const label of ["Values to change", "Item to change", "What to do", "Amount"]) expect(out).toContain(`aria-label="${label}"`);
    expect(out).toContain(">Glasses<");
    expect(out).toContain(">Mood<");
    expect(option(out, "glasses")).toContain("selected");
    expect(option(out, "add")).toContain("selected");
    expect(out).toContain(">Add to the number<");
    expect(out).toContain(">Take away from the number<");
    expect(out).toContain('value="2"');
    expect(out).not.toContain("Screen to open");
    expect(out).not.toContain("List to check");
  });
  it("reads a typed amount: whole numbers of 1 or more, anything else (empty while typing) is not an amount yet", () => {
    expect(parseAmount("12")).toBe(12);
    expect(parseAmount(" 3 ")).toBe(3);
    for (const t of ["", "0", "-2", "1.5", "abc", "1e3"]) expect(parseAmount(t), t).toBeUndefined();
  });

  it("shows the amount of a removal as a positive number", () => {
    const out = editor({ change: { store: "water", item: "glasses", add: -3 }, stores: [WATER] });
    expect(option(out, "remove")).toContain("selected");
    expect(out).toContain('value="3"');
  });
  it("offers to log an option or clear a choice", () => {
    const out = editor({ change: { store: "water", item: "mood", set: "bad" }, stores: [WATER] });
    expect(option(out, "log")).toContain("selected");
    expect(out).toContain(">Log an option<");
    expect(out).toContain(">Clear today’s choice<");
    expect(out).toContain('aria-label="Option to log"');
    expect(option(out, "bad")).toContain("selected");
    expect(out).toContain(">Good<");
    expect(out).not.toContain('aria-label="Amount"');
    expect(out).not.toContain(">Add to the number<");
  });
  it("offers to reset or clear a date", () => {
    const reset = editor({ change: { store: "water", item: "smoke", today: true }, stores: [WATER] });
    expect(option(reset, "today")).toContain("selected");
    expect(reset).toContain(">Reset to today<");
    expect(reset).toContain(">Clear the date<");
    const clear = editor({ change: { store: "water", item: "smoke", set: null }, stores: [WATER] });
    expect(option(clear, "clear")).toContain("selected");
  });
  it("calls the item of the surrounding row by that name, and stores {{ as.id }}", () => {
    const out = editor({ change: { store: "water", item: "{{ v.id }}", add: 1 }, stores: [WATER], repeatAs: { water: "v" } });
    expect(out).toContain("The item of this row");
    expect(option(out, "{{ v.id }}")).toContain("selected");
    expect(editor({ change: { store: "water", item: "glasses", add: 1 }, stores: [WATER] })).not.toContain("The item of this row");
  });
  it("flags values or an item that no longer exist", () => {
    expect(editor({ change: { store: "gone", item: "x", add: 1 }, stores: [WATER] })).toContain("gone (missing)");
    const out = editor({ change: { store: "water", item: "nope", add: 1 }, stores: [WATER] });
    expect(out).toContain("nope (missing)");
    expect(out).toContain("help-error");
  });
  it("says so when a node has more than one action, which the schema does not allow", () => {
    const out = editor({ value: { screen: "a" }, change: { store: "water", item: "glasses", add: 1 }, stores: [WATER] });
    expect(out).toContain("can’t both open a screen and change a value");
    const all = editor({ value: { screen: "a" }, check: { list: "h", item: "r" }, change: { store: "water", item: "glasses", add: 1 }, stores: [WATER] });
    expect(all).toContain("can’t open a screen, check today and change a value at once");
  });
  it("is wired into the property panel from the definition", () => {
    const def = { dataSources: [WATER], families: { s: { root: { type: "VStack", repeat: { items: "{{ water.items }}", as: "v" }, children: [{ type: "Text" }] } } } };
    const node = { type: "Text", text: "+", change: { store: "water", item: "{{ v.id }}", add: 1 } };
    const out = html(createElement(PropertyPanel, { node, path: ["families", "s", "root", "children", 0], scope: [], def, screens: [], onSet: () => {} }));
    expect(out).toContain("On tap");
    expect(out).toContain("The item of this row");
    expect(out).toContain('aria-label="Values to change"');
  });
});

// ------------------------------------------------------------------------------------- preview

describe("a change node in the preview", () => {
  const change = { store: "water", item: "glasses", add: 1, op: "add", value: 3, kind: "count", itemName: "Glasses", goal: 8, label: "Add 1 to Glasses, 3 of 8" };
  const render = (n: object) => html(createElement(NodeView, { node: n as Node, path: "/r", axis: "column" }));

  it("renders with what the data says, and does nothing when tapped", () => {
    const out = render({ type: "Text", text: "+", change });
    expect(out).toContain('data-change="');
    expect(out).toContain("&quot;item&quot;:&quot;glasses&quot;");
    expect(out).toContain('data-change-label="Add 1 to Glasses, 3 of 8"');
    expect(out).not.toContain("data-open");
  });
  it("a tap on it is not an open action", () => {
    const el = { closest: (sel: string) => (sel === "[data-open]" ? null : {}) };
    expect(openActionOf(el as never)).toBeUndefined();
  });
  it("leaves the attributes out when there is no change", () => {
    expect(render({ type: "Text", text: "+" })).not.toContain("data-change");
  });
});
