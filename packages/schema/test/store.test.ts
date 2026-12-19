import { describe, expect, it } from "vitest";
import {
  AuthoredNodeSchema,
  isHttpSource,
  isStoreSource,
  isTrackerSource,
  ResolvedNode,
  validateDefinitionChanges,
  validateResolvedLayout,
  validateResolvedScreen,
  WidgetDefinitionSchema,
  type DataSourceRef,
} from "../src/index.ts";

const count = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: `Count ${id}`, kind: "count", ...extra });
const choice = (id: string, extra: Record<string, unknown> = {}) => ({
  id, name: `Choice ${id}`, kind: "choice",
  options: [{ id: "good", label: "Good" }, { id: "bad", label: "Bad", icon: "check", color: "red" }],
  ...extra,
});
const date = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: `Date ${id}`, kind: "date", ...extra });
const store = (items: unknown[], extra: Record<string, unknown> = {}, id = "vals") => ({ id, store: { items, ...extra } });

function definition(dataSources: unknown[], extra: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    id: "wd_1",
    name: "Values",
    dataSources,
    refresh: { mode: "interval", minIntervalMinutes: 15, fallbackIntervalMinutes: 60 },
    families: { systemSmall: { root: { type: "Text", text: "hi" } } },
    ...extra,
  };
}

const parse = (dataSources: unknown[]) => WidgetDefinitionSchema.safeParse(definition(dataSources));

describe("store data source", () => {
  it("accepts count, choice and date items with their optional fields, and days", () => {
    const items = [
      count("water", { note: "8 a day", icon: "check", color: "blue", goal: 8, max: 20 }),
      choice("mood", { color: "#34C759" }),
      date("trip", { date: "2027-03-01" }),
      date("quit"),
    ];
    expect(parse([store(items, { days: 35 })]).success).toBe(true);
    expect(parse([store([count("a")])]).success).toBe(true);
  });

  it("is told apart from the other sources by its guards", () => {
    const ds = store([count("a")]) as DataSourceRef;
    expect(isStoreSource(ds)).toBe(true);
    expect(isTrackerSource(ds)).toBe(false);
    expect(isHttpSource(ds)).toBe(false);
    expect(isStoreSource({ id: "b", ref: "ds_x" })).toBe(false);
    expect(isStoreSource({ id: "t", tracker: { items: [] } })).toBe(false);
  });

  it("allows at most 50 items", () => {
    const items = (n: number) => Array.from({ length: n }, (_, i) => count(`c${i}`));
    expect(parse([store(items(50))]).success).toBe(true);
    expect(parse([store(items(51))]).success).toBe(false);
  });

  it("requires item ids matching /^[A-Za-z0-9_-]{1,64}$/, unique per store", () => {
    for (const id of ["", "has space", "a/b", "dot.dot", "x".repeat(65), "ü"]) {
      expect(parse([store([count(id)])]).success, JSON.stringify(id)).toBe(false);
    }
    expect(parse([store([count("x".repeat(64))])]).success).toBe(true);
    const dup = parse([store([count("a"), date("b"), choice("a")])]);
    expect(dup.success ? [] : dup.error.issues.map((i) => i.path.join("/"))).toContain("dataSources/0/store/items/2/id");
  });

  it("requires a name of at most 80 characters, and a note of at most 200", () => {
    expect(parse([store([{ id: "a", kind: "count" }])]).success).toBe(false);
    expect(parse([store([count("a", { name: "" })])]).success).toBe(false);
    expect(parse([store([count("a", { name: "n".repeat(81) })])]).success).toBe(false);
    expect(parse([store([count("a", { note: "n".repeat(201) })])]).success).toBe(false);
    expect(parse([store([count("a", { note: "n".repeat(200) })])]).success).toBe(true);
  });

  it("requires a known icon name and a color literal", () => {
    expect(parse([store([count("a", { icon: "no-such-icon" })])]).success).toBe(false);
    expect(parse([store([count("a", { color: "banana" })])]).success).toBe(false);
  });

  it("limits days to 7…371 integers", () => {
    for (const days of [6, 372, 10.5]) expect(parse([store([count("a")], { days })]).success, String(days)).toBe(false);
    for (const days of [7, 35, 371]) expect(parse([store([count("a")], { days })]).success, String(days)).toBe(true);
  });

  it("rejects unknown kinds, a missing kind and unknown keys (no `step`)", () => {
    expect(parse([store([{ id: "a", name: "A", kind: "scale" }])]).success).toBe(false);
    expect(parse([store([{ id: "a", name: "A" }])]).success).toBe(false);
    expect(parse([store([count("a", { step: 1 })])]).success).toBe(false);
    expect(parse([store([count("a", { options: [] })])]).success).toBe(false);
    expect(parse([store([date("a", { goal: 1 })])]).success).toBe(false);
    expect(parse([{ ...store([count("a")]), ref: "ds_x" }]).success).toBe(false);
    expect(parse([store([count("a")], { extra: 1 })]).success).toBe(false);
  });

  it("limits goal and max to integers ≥ 1", () => {
    for (const goal of [0, -1, 1.5]) expect(parse([store([count("a", { goal })])]).success, `goal ${goal}`).toBe(false);
    for (const max of [0, -1, 2.5]) expect(parse([store([count("a", { max })])]).success, `max ${max}`).toBe(false);
    expect(parse([store([count("a", { goal: 1, max: 1 })])]).success).toBe(true);
  });

  it("needs 2…10 choice options with unique ids", () => {
    const opts = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `o${i}`, label: `Option ${i}` }));
    expect(parse([store([choice("m", { options: opts(1) })])]).success).toBe(false);
    expect(parse([store([choice("m", { options: opts(2) })])]).success).toBe(true);
    expect(parse([store([choice("m", { options: opts(10) })])]).success).toBe(true);
    expect(parse([store([choice("m", { options: opts(11) })])]).success).toBe(false);
    expect(parse([store([{ id: "m", name: "M", kind: "choice" }])]).success).toBe(false);
    const dup = parse([store([choice("m", { options: [{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "a", label: "C" }] })])]);
    expect(dup.success ? [] : dup.error.issues.map((i) => i.path.join("/"))).toContain("dataSources/0/store/items/0/options/2/id");
    expect(parse([store([choice("m", { options: [{ id: "bad id", label: "A" }, { id: "b", label: "B" }] })])]).success).toBe(false);
    expect(parse([store([choice("m", { options: [{ id: "a", label: "" }, { id: "b", label: "B" }] })])]).success).toBe(false);
  });

  it("needs a real YYYY-MM-DD date", () => {
    for (const d of ["2027-3-1", "2027-02-30", "2027-13-01", "tomorrow", "2027-03-01T00:00:00Z", ""]) {
      expect(parse([store([date("a", { date: d })])]).success, d).toBe(false);
    }
    expect(parse([store([date("a", { date: "2028-02-29" })])]).success).toBe(true);
  });
});

const tap = { type: "Text", text: "+1" };
const addTap = { ...tap, change: { store: "vals", item: "water", add: 1 } };

describe("change action: authored", () => {
  const authored = (change: unknown, extra: Record<string, unknown> = {}) => AuthoredNodeSchema.safeParse({ ...tap, change, ...extra });

  it("takes exactly one of add, set (id or null) and today", () => {
    expect(authored({ store: "vals", item: "water", add: 2 }).success).toBe(true);
    expect(authored({ store: "vals", item: "water", add: -1 }).success).toBe(true);
    expect(authored({ store: "vals", item: "mood", set: "good" }).success).toBe(true);
    expect(authored({ store: "vals", item: "mood", set: null }).success).toBe(true);
    expect(authored({ store: "vals", item: "trip", today: true }).success).toBe(true);
    expect(authored({ store: "vals", item: "trip" }).success).toBe(false);
    expect(authored({ store: "vals", item: "w", add: 1, set: "a" }).success).toBe(false);
    expect(authored({ store: "vals", item: "w", add: 1, today: true }).success).toBe(false);
    expect(authored({ store: "vals", item: "w", set: null, today: true }).success).toBe(false);
    expect(authored({ store: "vals", item: "w", add: 1, set: null }).success).toBe(false);
  });

  it("limits add to a non-zero integer and today to true", () => {
    for (const add of [0, 1.5, "1"]) expect(authored({ store: "vals", item: "w", add }).success, String(add)).toBe(false);
    expect(authored({ store: "vals", item: "w", today: false }).success).toBe(false);
    expect(authored({ store: "vals", item: "w", set: 3 }).success).toBe(false);
  });

  it("takes a binding for item, and requires store and item", () => {
    expect(authored({ store: "vals", item: "{{ item.id }}", add: 1 }).success).toBe(true);
    expect(authored({ item: "water", add: 1 }).success).toBe(false);
    expect(authored({ store: "vals", add: 1 }).success).toBe(false);
    expect(authored({ store: "", item: "water", add: 1 }).success).toBe(false);
  });

  it("rejects the server-filled fields and unknown keys", () => {
    for (const extra of [{ op: "add" }, { value: 1 }, { kind: "count" }, { itemName: "W" }, { goal: 8 }, { optionLabel: "x" }, { label: "x" }, { other: 1 }]) {
      expect(authored({ store: "vals", item: "w", add: 1, ...extra }).success, JSON.stringify(extra)).toBe(false);
    }
  });

  it("is a schema error together with nothing else, but is allowed on any node type", () => {
    expect(AuthoredNodeSchema.safeParse({ type: "VStack", children: [], change: { store: "vals", item: "w", add: 1 } }).success).toBe(true);
  });
});

describe("change action: resolved", () => {
  const add = {
    store: "vals", item: "water", add: 1, op: "add", value: 3, kind: "count", itemName: "Glasses", goal: 8, label: "Add 1 to Glasses, 3 of 8",
  };
  const resolved = (change: unknown) => ResolvedNode.safeParse({ ...tap, change });

  it("carries what devices need, per operation", () => {
    expect(resolved(add).success).toBe(true);
    expect(resolved({ ...add, goal: undefined, label: "Add 1 to Glasses, 3" }).success).toBe(true);
    expect(resolved({ store: "vals", item: "mood", set: "good", op: "set", value: null, kind: "choice", itemName: "Mood", optionLabel: "Good", label: "Log Good for Mood" }).success).toBe(true);
    expect(resolved({ store: "vals", item: "mood", set: null, op: "clear", value: "good", kind: "choice", itemName: "Mood", label: "Clear Mood" }).success).toBe(true);
    expect(resolved({ store: "vals", item: "quit", set: null, op: "clear", value: "2026-12-01", kind: "date", itemName: "Days since smoking", label: "Clear Days since smoking" }).success).toBe(true);
    expect(resolved({ store: "vals", item: "quit", today: true, op: "today", value: null, kind: "date", itemName: "Days since smoking", label: "Reset Days since smoking" }).success).toBe(true);
  });

  it("allows value to be a number, an option id, a day or null", () => {
    for (const value of [0, "good", "2026-12-19", null]) expect(resolved({ ...add, value }).success, String(value)).toBe(true);
    for (const value of [true, {}, [1]]) expect(resolved({ ...add, value }).success, JSON.stringify(value)).toBe(false);
  });

  it("requires op, value, kind, itemName and label, with known op and kind", () => {
    for (const key of ["op", "value", "kind", "itemName", "label"]) {
      const { [key]: _drop, ...rest } = add as Record<string, unknown>;
      expect(resolved(rest).success, `missing ${key}`).toBe(false);
    }
    expect(resolved({ ...add, op: "remove" }).success).toBe(false);
    expect(resolved({ ...add, kind: "scale" }).success).toBe(false);
    expect(resolved({ ...add, extra: 1 }).success).toBe(false);
  });

  it("needs add for op add and set for op set, and rejects an op that disagrees", () => {
    expect(resolved({ ...add, add: undefined }).success).toBe(false);
    expect(resolved({ ...add, add: 0 }).success).toBe(false);
    expect(resolved({ ...add, set: "x" }).success).toBe(false);
    expect(resolved({ ...add, op: "set", set: "x" }).success).toBe(false);
    expect(resolved({ ...add, op: "set", add: undefined }).success).toBe(false);
    expect(resolved({ ...add, op: "clear", add: undefined, set: "x" }).success).toBe(false);
    expect(resolved({ ...add, op: "today", add: undefined }).success).toBe(true);
    expect(resolved({ ...add, op: "today", add: undefined, today: true }).success).toBe(true);
    expect(resolved({ ...add, op: "today", add: undefined, set: null }).success).toBe(false);
  });
});

describe("change action: node rules", () => {
  const resolvedTap = { type: "Text", text: "+1", change: { store: "vals", item: "water", add: 1, op: "add", value: 0, kind: "count", itemName: "Water", label: "Add 1 to Water, 0" } };
  const errors = (issues: { level: string }[]) => issues.filter((i) => i.level === "error");

  it("must name a store source of the definition when store ids are known", () => {
    const issues = validateResolvedLayout("systemMedium", { root: resolvedTap }, [], [], ["other"]);
    expect(issues).toContainEqual(expect.objectContaining({ level: "error", path: "/families/systemMedium/root/change", message: expect.stringContaining("vals") }));
    expect(errors(validateResolvedLayout("systemMedium", { root: resolvedTap }, [], [], ["vals"]))).toEqual([]);
    const screen = validateResolvedScreen("s", { root: resolvedTap }, [], [], []);
    expect(screen).toContainEqual(expect.objectContaining({ level: "error", screen: "s", path: "/screens/s/root/change" }));
    expect(errors(validateResolvedScreen("s", { root: resolvedTap }, [], [], ["vals"]))).toEqual([]);
  });

  it("is checked in the resolved schema too", () => {
    const bad = { ...resolvedTap, change: { store: "vals", item: "water" } };
    expect(errors(validateResolvedLayout("systemMedium", { root: bad }, [], [], ["vals"])).length).toBeGreaterThan(0);
  });

  it("is an error together with open or check, in layouts and screens", () => {
    const withOpen = { ...resolvedTap, open: { screen: "s" } };
    const withCheck = { ...resolvedTap, check: { list: "habits", item: "run" } };
    for (const node of [withOpen, withCheck]) {
      const issues = validateResolvedLayout("systemMedium", { root: node }, ["s"], ["habits"], ["vals"]);
      expect(issues).toContainEqual(expect.objectContaining({ level: "error", path: "/families/systemMedium/root", message: expect.stringContaining("change") }));
      const screen = validateResolvedScreen("s", { root: { type: "VStack", children: [node] } }, ["s"], ["habits"], ["vals"]);
      expect(screen).toContainEqual(expect.objectContaining({ level: "error", screen: "s", path: "/screens/s/root/children/0" }));
    }
  });

  it("is ignored on hidden nodes, and doesn't trigger the systemSmall multi-open warning", () => {
    expect(errors(validateResolvedLayout("systemMedium", { root: { ...resolvedTap, hidden: true } }, [], [], []))).toEqual([]);
    const open = { type: "Text", text: "open", open: { screen: "s" } };
    const root = { type: "VStack", children: [open, resolvedTap, { ...resolvedTap }] };
    expect(validateResolvedLayout("systemSmall", { root }, ["s"], [], ["vals"])).toEqual([]);
  });
});

describe("validateDefinitionChanges (publish)", () => {
  const sources = [
    store([count("water", { goal: 8 }), choice("mood"), date("trip")]),
    { id: "habits", tracker: { items: [{ id: "run", name: "Run" }] } },
  ];
  const run = (root: unknown, ds: unknown[] = sources) => {
    const def = WidgetDefinitionSchema.parse(definition(ds, { families: { systemMedium: { root } }, screens: { s: { root } } }));
    return validateDefinitionChanges(def);
  };
  const withChange = (change: unknown, extra: Record<string, unknown> = {}) => ({ type: "VStack", children: [{ ...tap, change, ...extra }] });

  it("accepts operations that fit their item's kind", () => {
    for (const change of [
      { store: "vals", item: "water", add: 2 },
      { store: "vals", item: "water", add: -1 },
      { store: "vals", item: "mood", set: "bad" },
      { store: "vals", item: "mood", set: null },
      { store: "vals", item: "trip", set: null },
      { store: "vals", item: "trip", today: true },
      { store: "vals", item: "{{ item.id }}", add: 1 },
      { store: "vals", item: "mood", set: "{{ opt.id }}" },
    ]) expect(run(withChange(change)), JSON.stringify(change)).toEqual([]);
  });

  it("reports an unknown store, and a store that is not a store source", () => {
    const missing = run(withChange({ store: "nope", item: "water", add: 1 }));
    expect(missing).toContainEqual(expect.objectContaining({ level: "error", family: "systemMedium", path: "/families/systemMedium/root/children/0/change", message: expect.stringContaining("nope") }));
    expect(missing).toContainEqual(expect.objectContaining({ level: "error", screen: "s", path: "/screens/s/root/children/0/change" }));
    expect(run(withChange({ store: "habits", item: "run", add: 1 })).length).toBeGreaterThan(0);
  });

  it("reports a literal item the store doesn't have, but not a bound one", () => {
    expect(run(withChange({ store: "vals", item: "ghost", add: 1 }))).toContainEqual(
      expect.objectContaining({ level: "error", path: "/families/systemMedium/root/children/0/change", message: expect.stringContaining("ghost") }),
    );
  });

  it("reports an operation that doesn't fit the item's kind", () => {
    for (const change of [
      { store: "vals", item: "mood", add: 1 },
      { store: "vals", item: "trip", add: 1 },
      { store: "vals", item: "water", set: "good" },
      { store: "vals", item: "water", set: null },
      { store: "vals", item: "trip", set: "good" },
      { store: "vals", item: "water", today: true },
      { store: "vals", item: "mood", today: true },
    ]) {
      expect(run(withChange(change)).filter((i) => i.level === "error").length, JSON.stringify(change)).toBeGreaterThan(0);
    }
  });

  it("reports a literal set option the choice doesn't have", () => {
    expect(run(withChange({ store: "vals", item: "mood", set: "meh" }))).toContainEqual(
      expect.objectContaining({ level: "error", message: expect.stringContaining("meh") }),
    );
  });

  it("reports change together with open or check", () => {
    const change = { store: "vals", item: "water", add: 1 };
    expect(run(withChange(change, { open: { screen: "s" } })).length).toBeGreaterThan(0);
    expect(run(withChange(change, { check: { list: "habits", item: "run" } })).length).toBeGreaterThan(0);
  });
});
