import { describe, expect, it } from "vitest";
import {
  AuthoredNodeSchema,
  isHttpSource,
  isTrackerSource,
  ResolvedNode,
  validateResolvedLayout,
  validateResolvedScreen,
  WidgetDefinitionSchema,
  type DataSourceRef,
} from "../src/index.ts";

const item = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: `Habit ${id}`, ...extra });
const tracker = (items: unknown[], extra: Record<string, unknown> = {}) => ({ id: "habits", tracker: { items, ...extra } });

function definition(dataSources: unknown[]) {
  return {
    schemaVersion: 1,
    id: "wd_1",
    name: "Habits",
    dataSources,
    refresh: { mode: "interval", minIntervalMinutes: 15, fallbackIntervalMinutes: 60 },
    families: { systemSmall: { root: { type: "Text", text: "hi" } } },
  };
}

const parse = (dataSources: unknown[]) => WidgetDefinitionSchema.safeParse(definition(dataSources));
const messages = (r: ReturnType<typeof parse>) => (r.success ? [] : r.error.issues.map((i) => `${i.path.join("/")}: ${i.message}`));

describe("tracker data source", () => {
  it("accepts items with optional note, icon and color, and days", () => {
    const r = parse([tracker([item("run", { note: "5 km", icon: "check", color: "#34C759" }), item("water-2_x")], { days: 168 })]);
    expect(messages(r)).toEqual([]);
  });

  it("is told apart from the other sources by its guards", () => {
    const ds = tracker([item("a")]) as DataSourceRef;
    expect(isTrackerSource(ds)).toBe(true);
    expect(isHttpSource(ds)).toBe(false);
    expect(isTrackerSource({ id: "b", ref: "ds_x" })).toBe(false);
    expect(isTrackerSource({ id: "w", http: { url: "https://example.com" } })).toBe(false);
    expect(isHttpSource({ id: "w", http: { url: "https://example.com" } })).toBe(true);
  });

  it("allows at most 50 items", () => {
    const items = (n: number) => Array.from({ length: n }, (_, i) => item(`h${i}`));
    expect(parse([tracker(items(50))]).success).toBe(true);
    expect(parse([tracker(items(51))]).success).toBe(false);
  });

  it("requires item ids matching /^[A-Za-z0-9_-]{1,64}$/", () => {
    for (const id of ["", "has space", "a/b", "dot.dot", "x".repeat(65), "ü"]) {
      expect(parse([tracker([item(id)])]).success, JSON.stringify(id)).toBe(false);
    }
    expect(parse([tracker([item("x".repeat(64))])]).success).toBe(true);
  });

  it("requires unique item ids, reporting the duplicate's position", () => {
    const r = parse([tracker([item("a"), item("b"), item("a")])]);
    expect(messages(r)).toContainEqual(expect.stringContaining("dataSources/0/tracker/items/2/id"));
  });

  it("requires a name of at most 80 characters, and a note of at most 200", () => {
    expect(parse([tracker([{ id: "a" }])]).success).toBe(false);
    expect(parse([tracker([{ id: "a", name: "" }])]).success).toBe(false);
    expect(parse([tracker([item("a", { name: "n".repeat(81) })])]).success).toBe(false);
    expect(parse([tracker([item("a", { name: "n".repeat(80) })])]).success).toBe(true);
    expect(parse([tracker([item("a", { note: "n".repeat(201) })])]).success).toBe(false);
    expect(parse([tracker([item("a", { note: "n".repeat(200) })])]).success).toBe(true);
  });

  it("requires a known icon name and a color literal", () => {
    expect(parse([tracker([item("a", { icon: "no-such-icon" })])]).success).toBe(false);
    expect(parse([tracker([item("a", { color: "banana" })])]).success).toBe(false);
    expect(parse([tracker([item("a", { color: "green" })])]).success).toBe(true);
  });

  it("limits days to 7…371 integers", () => {
    for (const days of [6, 372, 10.5]) expect(parse([tracker([item("a")], { days })]).success, String(days)).toBe(false);
    for (const days of [7, 168, 371]) expect(parse([tracker([item("a")], { days })]).success, String(days)).toBe(true);
  });

  it("rejects unknown keys and follows the source id rules", () => {
    expect(parse([tracker([item("a", { extra: 1 })])]).success).toBe(false);
    expect(parse([{ ...tracker([item("a")]), id: "9bad" }]).success).toBe(false);
    expect(parse([{ ...tracker([item("a")]), id: "my-list" }]).success).toBe(false);
    expect(parse([{ ...tracker([item("a")]), ref: "ds_x" }]).success).toBe(false);
  });

  it("counts toward the data source limit", () => {
    const many = Array.from({ length: 11 }, (_, i) => ({ ...tracker([item("a")]), id: `l${i}` }));
    expect(parse(many).success).toBe(false);
  });
});

describe("Heatmap node", () => {
  const heat = { type: "Heatmap", values: [1, 0, true, false, 3] };

  it("parses resolved and authored, with every prop", () => {
    const full = { ...heat, rows: 7, color: "green", emptyColor: "#00000026", shape: "circle", spacing: 2 };
    expect(ResolvedNode.safeParse(full).success).toBe(true);
    expect(AuthoredNodeSchema.safeParse(full).success).toBe(true);
    expect(ResolvedNode.safeParse(heat).success).toBe(true);
  });

  it("allows bindings only when authored", () => {
    const bound = { type: "Heatmap", values: "{{ item.days.done }}", rows: "{{ n }}", color: "{{ item.color }}", shape: "{{ s }}", spacing: "{{ g }}" };
    expect(AuthoredNodeSchema.safeParse(bound).success).toBe(true);
    expect(ResolvedNode.safeParse(bound).success).toBe(false);
  });

  it("limits values to 400 numbers or booleans", () => {
    expect(ResolvedNode.safeParse({ type: "Heatmap", values: Array(400).fill(true) }).success).toBe(true);
    expect(ResolvedNode.safeParse({ type: "Heatmap", values: Array(401).fill(true) }).success).toBe(false);
    expect(ResolvedNode.safeParse({ type: "Heatmap", values: ["x"] }).success).toBe(false);
    expect(ResolvedNode.safeParse({ type: "Heatmap" }).success).toBe(false);
  });

  it("limits rows to integers 1…14, spacing to 0…8, and shape to circle or square", () => {
    const ok = (extra: object) => ResolvedNode.safeParse({ ...heat, ...extra }).success;
    expect([ok({ rows: 0 }), ok({ rows: 15 }), ok({ rows: 2.5 }), ok({ rows: 1 }), ok({ rows: 14 })]).toEqual([false, false, false, true, true]);
    expect([ok({ spacing: -1 }), ok({ spacing: 9 }), ok({ spacing: 0 }), ok({ spacing: 8 })]).toEqual([false, false, true, true]);
    expect([ok({ shape: "circle" }), ok({ shape: "square" }), ok({ shape: "star" })]).toEqual([true, true, false]);
  });

  it("accepts common props such as check", () => {
    expect(ResolvedNode.safeParse({ ...heat, padding: 4, check: { list: "habits", item: "run" } }).success).toBe(true);
  });
});

describe("check action", () => {
  const tap = { type: "Text", text: "Done", check: { list: "habits", item: "run", done: true } };

  it("resolved nodes carry done; authored ones take a binding for item and no done", () => {
    expect(ResolvedNode.safeParse(tap).success).toBe(true);
    expect(ResolvedNode.safeParse({ ...tap, check: { list: "habits", item: "run" } }).success).toBe(true);
    expect(AuthoredNodeSchema.safeParse({ type: "Text", text: "x", check: { list: "habits", item: "{{ item.id }}" } }).success).toBe(true);
    expect(AuthoredNodeSchema.safeParse({ ...tap }).success).toBe(false);
    expect(ResolvedNode.safeParse({ ...tap, check: { list: "habits" } }).success).toBe(false);
    expect(ResolvedNode.safeParse({ ...tap, check: { list: "habits", item: "run", extra: 1 } }).success).toBe(false);
  });

  it("is an error together with open", () => {
    const both = { ...tap, open: { screen: "habits" } };
    const issues = validateResolvedLayout("systemMedium", { root: both }, ["habits"], ["habits"]);
    expect(issues).toContainEqual(expect.objectContaining({ level: "error", path: "/families/systemMedium/root", message: expect.stringContaining("check") }));
    const screen = validateResolvedScreen("habits", { root: { type: "VStack", children: [both] } }, ["habits"], ["habits"]);
    expect(screen).toContainEqual(expect.objectContaining({ level: "error", screen: "habits", path: "/screens/habits/root/children/0" }));
  });

  it("must name a tracker source of the definition", () => {
    const issues = validateResolvedLayout("systemMedium", { root: tap }, [], ["other"]);
    expect(issues).toContainEqual(expect.objectContaining({ level: "error", path: "/families/systemMedium/root/check", message: expect.stringContaining("habits") }));
    expect(validateResolvedLayout("systemMedium", { root: tap }, [], ["habits"]).filter((i) => i.level === "error")).toEqual([]);
    const screen = validateResolvedScreen("s", { root: tap }, [], []);
    expect(screen).toContainEqual(expect.objectContaining({ level: "error", screen: "s", path: "/screens/s/root/check" }));
  });

  it("is ignored on hidden nodes", () => {
    const issues = validateResolvedLayout("systemMedium", { root: { ...tap, hidden: true } }, [], []);
    expect(issues.filter((i) => i.level === "error")).toEqual([]);
  });

  it("doesn't trigger the systemSmall multi-open warning", () => {
    const open = { type: "Text", text: "open", open: { screen: "habits" } };
    const root = { type: "VStack", children: [open, { ...tap, check: { list: "habits", item: "a", done: false } }, { ...tap }] };
    const issues = validateResolvedLayout("systemSmall", { root }, ["habits"], ["habits"]);
    expect(issues).toEqual([]);
  });
});
