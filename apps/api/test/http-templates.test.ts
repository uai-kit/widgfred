import { FAMILIES, TEMPLATES, type WidgetDefinition } from "@widgfred/schema";
import { describe, expect, it } from "vitest";
import type { Clock } from "../src/types.ts";
import { makeHarness } from "./helpers.ts";

const fixedClock = (ms: number): Clock => ({
  now: () => ms,
  setTimeout(fn, delay) {
    const h = setTimeout(fn, Math.min(delay, 0));
    return () => clearTimeout(h);
  },
});

const findNodes = (n: any, pred: (x: any) => boolean, acc: any[] = []): any[] => {
  if (!n || typeof n !== "object") return acc;
  if (pred(n)) acc.push(n);
  for (const c of n.children ?? []) findNodes(c, pred, acc);
  return acc;
};

/** The node tree without hidden nodes, as devices show it. */
const visible = (n: any): any =>
  n && typeof n === "object" ? { ...n, children: (n.children ?? []).filter((c: any) => !c.hidden).map(visible) } : n;

const previewAt = async (def: WidgetDefinition, ms: number, data: "sample" | "live" = "sample"): Promise<Preview> => {
  const res = await makeHarness({ clock: fixedClock(ms) }).req("POST", "/v1/builder/preview", { body: { definition: def, data } });
  expect(res.status).toBe(200);
  return (await res.json()) as Preview;
};

type Preview = {
  issues: { level: string; path: string; message: string; family?: string; screen?: string }[];
  snapshots: Record<string, any>;
  screens: Record<string, any>;
  scope: Record<string, any>;
};

const preview = async (def: WidgetDefinition): Promise<Preview> => {
  const res = await makeHarness().req("POST", "/v1/builder/preview", { body: { definition: def, data: "sample" } });
  expect(res.status).toBe(200);
  return (await res.json()) as Preview;
};

describe("every starter template resolves in sample mode (families and screens)", () => {
  it.each(TEMPLATES.map((t) => [t.id, t] as const))("%s: no error issues, a snapshot per family, a snapshot per screen", async (_id, def) => {
    const out = await preview(def);
    expect(out.issues.filter((i) => i.level === "error")).toEqual([]);
    for (const family of FAMILIES) {
      if (def.families[family]) expect(out.snapshots[family], `${family} snapshot`).toBeDefined();
    }
    for (const id of Object.keys(def.screens ?? {})) expect(out.screens[id], `${id} screen`).toBeDefined();
  });

  it.each(TEMPLATES.map((t) => [t.id, t] as const))("%s: zero issues of any level (warnings included) for every family and screen", async (_id, def) => {
    const out = await preview(def);
    expect(out.issues).toEqual([]);
  });

  it("weather: transform output, icons from the catalog and the 3-day row", async () => {
    const out = await preview(TEMPLATES.find((t) => t.id === "tpl_weather")!);
    expect(out.scope.weather).toMatchObject({ temperature: 9, label: "Overcast", icon: "cloud" });
    expect(out.scope.weather.days).toHaveLength(7);
    expect(out.scope.weather.days[0]).toMatchObject({ weekday: "Today", label: "Rain", high: 10, low: 6 });
    const medium = JSON.stringify(out.snapshots.systemMedium);
    expect(medium).toContain("Today");
    expect(medium.match(/"high"|° \/ /g)!.length).toBe(3);
    expect(Object.keys(out.screens)).toEqual(["forecast"]);
  });

  it("hacker news: items shaped as documented, Ask HN has no host, and the story screen shows what's there", async () => {
    const def = TEMPLATES.find((t) => t.id === "tpl_hn_reader")!;
    const out = await preview(def);
    const { items } = out.scope.hn as { items: Record<string, unknown>[] };
    expect(items).toHaveLength(20);
    expect(items[0]).toMatchObject({ id: "50924121", title: "Internet Friends", points: 2972, comments: 602, author: "bergie", host: "xkcd.com" });
    expect(items.find((i) => String(i.title).startsWith("Ask HN"))).toMatchObject({ host: "" });
    expect(out.snapshots.systemMedium).toBeDefined();

    const res = await makeHarness().req("POST", "/v1/builder/preview", {
      body: { definition: def, data: "sample", screenParams: { story: { id: "50936177" } } },
    });
    const story = JSON.stringify(((await res.json()) as Preview).screens.story);
    expect(story).toContain("Ask HN: Google disabled");
    expect(story).toContain("natezwe");
    expect(story).toContain("Long time lurker here.");
  });

  it("habit tracker: first habit in the widgets, every habit as a checkable card in the habits screen", async () => {
    const def = TEMPLATES.find((t) => t.id === "tpl_habit_tracker")!;
    expect(def).toBeDefined();
    const out = await preview(def);
    const names = ["Morning Run", "Drink Water", "Push-ups", "Read 20 pages", "Meditate", "Journal"];
    expect((out.scope.habits.items as { name: string }[]).map((i) => i.name)).toEqual(names);
    const find = (n: any, pred: (x: any) => boolean, acc: any[] = []): any[] => {
      if (!n || typeof n !== "object") return acc;
      if (pred(n)) acc.push(n);
      for (const c of n.children ?? []) find(c, pred, acc);
      return acc;
    };
    const medium = out.snapshots.systemMedium.root;
    expect(medium.open).toMatchObject({ screen: "habits" });
    expect(find(medium, (n) => n.check)).toHaveLength(1);
    expect(find(medium, (n) => n.check)[0].check).toMatchObject({ list: "habits", item: "run" });
    expect(typeof find(medium, (n) => n.check)[0].check.done).toBe("boolean");
    expect(find(medium, (n) => n.type === "Heatmap")[0].values.length).toBeGreaterThanOrEqual(168);
    expect(JSON.stringify(medium)).toContain("Morning Run");
    const small = out.snapshots.systemSmall.root;
    expect(small.open).toMatchObject({ screen: "habits" });
    expect(find(small, (n) => n.type === "Heatmap")).toHaveLength(1);
    const screen = out.screens.habits.root;
    const checks = find(screen, (n) => n.check).map((n) => n.check.item);
    expect(checks).toEqual(["run", "water", "push-ups", "read", "meditate", "journal"]);
    expect(find(screen, (n) => n.type === "Heatmap")).toHaveLength(6);
    for (const n of names) expect(JSON.stringify(screen)).toContain(n);
  });

  it("water: a glass counter with −/+ buttons in every family and screen, and a week of bars", async () => {
    const def = TEMPLATES.find((t) => t.id === "tpl_water")!;
    expect(def).toBeDefined();
    expect(def.app).toMatchObject({ home: "water" });
    const out = await preview(def);
    for (const root of [out.snapshots.systemSmall.root, out.snapshots.systemMedium.root, out.screens.water.root]) {
      const changes = findNodes(root, (n) => n.change).map((n) => n.change);
      expect(changes.map((c) => c.add)).toEqual([-1, 1]);
      expect(changes[1]).toMatchObject({ store: "water", item: "glasses", op: "add", kind: "count", goal: 8 });
      expect(changes[1].label).toMatch(/^Add 1 to Water, \d+ of 8$/);
    }
    expect(findNodes(out.snapshots.systemMedium.root, (n) => n.type === "Chart")[0].data).toHaveLength(7);
    expect(findNodes(out.screens.water.root, (n) => n.type === "Chart")[0].data).toHaveLength(35);
  });

  it.each(["tpl_water", "tpl_days_since", "tpl_mood", "tpl_habit_tracker"])("%s: every family and screen resolves live (no stored values yet) with no issues", async (id) => {
    const def = TEMPLATES.find((t) => t.id === id)!;
    const out = await previewAt(def, Date.UTC(2027, 2, 24, 12), "live");
    expect(out.issues).toEqual([]);
    for (const family of FAMILIES) if (def.families[family]) expect(out.snapshots[family], `${family} snapshot`).toBeDefined();
    for (const screen of Object.keys(def.screens ?? {})) expect(out.screens[screen], `${screen} screen`).toBeDefined();
  });

  it.each([
    ["tpl_water", ["accessoryCircular", "accessoryRectangular", "accessoryInline"]],
    ["tpl_days_since", ["accessoryRectangular", "accessoryInline"]],
    ["tpl_mood", ["accessoryCircular", "accessoryInline"]],
    ["tpl_habit_tracker", ["accessoryCircular", "accessoryInline"]],
  ] as const)("%s has Lock Screen sizes %j that resolve live and in sample mode, with the soft backdrop on", async (id, families) => {
    const def = TEMPLATES.find((t) => t.id === id)!;
    expect(Object.keys(def.families).filter((f) => f.startsWith("accessory"))).toEqual(families);
    for (const data of ["sample", "live"] as const) {
      const out = await previewAt(def, Date.UTC(2027, 2, 24, 12), data);
      expect(out.issues, data).toEqual([]);
      for (const family of families) expect(out.snapshots[family]?.lockScreenBackground, `${data} ${family}`).toBe(true);
      expect(out.snapshots.systemSmall?.lockScreenBackground).toBeUndefined();
    }
  });

  it("turning the soft backdrop off is carried in Lock Screen snapshots and changes their hash only", async () => {
    const def = TEMPLATES.find((t) => t.id === "tpl_water")!;
    const at = Date.UTC(2027, 2, 24, 12);
    const on = await previewAt(def, at, "live");
    const off = await previewAt({ ...def, lockScreenBackground: false }, at, "live");
    expect(off.issues).toEqual([]);
    expect(off.snapshots.accessoryCircular.lockScreenBackground).toBe(false);
    expect(off.snapshots.accessoryCircular.hash).not.toBe(on.snapshots.accessoryCircular.hash);
    expect(off.snapshots.accessoryInline.hash).not.toBe(on.snapshots.accessoryInline.hash);
    expect(off.snapshots.systemSmall.hash).toBe(on.snapshots.systemSmall.hash);
  });

  it("days since, mood and habit tracker Lock Screen sizes show their values and buttons", async () => {
    const at = Date.UTC(2027, 2, 24, 12);
    const texts = (out: Preview, f: string) =>
      findNodes(visible(out.snapshots[f].root), (n) => n.type === "Text" || n.type === "Gauge").map((n) => n.text ?? n.currentValueLabel).join(" ");

    const days = await previewAt(TEMPLATES.find((t) => t.id === "tpl_days_since")!, at, "live");
    expect(texts(days, "accessoryRectangular")).toBe("Smoke-free Tap Reset to start Reset");
    expect(texts(days, "accessoryInline")).toBe("Smoke-free not started");
    expect(findNodes(days.snapshots.accessoryRectangular.root, (n) => n.change?.today === true)).toHaveLength(1);
    const daysSample = await previewAt(TEMPLATES.find((t) => t.id === "tpl_days_since")!, at, "sample");
    expect(texts(daysSample, "accessoryInline")).toMatch(/^Smoke-free \d+ days?$/);

    const mood = await previewAt(TEMPLATES.find((t) => t.id === "tpl_mood")!, at, "live");
    expect(texts(mood, "accessoryCircular")).toBe("? Mood");
    expect(texts(mood, "accessoryInline")).toBe("Mood: not logged");
    expect(mood.snapshots.accessoryCircular.root.open).toEqual({ screen: "mood" });
    const moodSample = await previewAt(TEMPLATES.find((t) => t.id === "tpl_mood")!, at, "sample");
    expect(texts(moodSample, "accessoryInline")).toMatch(/^Mood: (Great|Good|Okay|Low|Bad)$/);
    expect(texts(moodSample, "accessoryCircular")).toMatch(/^(😄|🙂|😐|😕|😞) Mood$/u);

    const habitsDef = TEMPLATES.find((t) => t.id === "tpl_habit_tracker")!;
    const n = (habitsDef.dataSources[0] as { tracker: { items: unknown[] } }).tracker.items.length;
    const habits = await previewAt(habitsDef, at, "live");
    expect(texts(habits, "accessoryCircular")).toBe(`0/${n}`);
    expect(texts(habits, "accessoryInline")).toBe(`0 of ${n} habits`);
    expect(habits.snapshots.accessoryCircular.root).toMatchObject({ type: "Gauge", value: 0, min: 0, max: n, open: { screen: "habits" } });
  });

  it("habit tracker's round gauge keeps a range when there are no habits", async () => {
    const def = structuredClone(TEMPLATES.find((t) => t.id === "tpl_habit_tracker")!);
    const gauge = def.families.accessoryCircular!.root as unknown as { max: unknown };
    expect(gauge.max).toBe("{{ $max([$count(habits.items), 1]) }}");
  });

  it("water's Lock Screen sizes show the count and add a glass", async () => {
    const out = await previewAt(TEMPLATES.find((t) => t.id === "tpl_water")!, Date.UTC(2027, 2, 24, 12), "live");
    const texts = (f: string) =>
      findNodes(visible(out.snapshots[f].root), (n) => n.type === "Text" || n.type === "Gauge").map((n) => n.text ?? n.currentValueLabel).join(" ");
    const adds = (f: string) => findNodes(out.snapshots[f].root, (n) => n.change?.add === 1).length;
    expect(texts("accessoryCircular")).toContain("0/8");
    expect(texts("accessoryRectangular")).toContain("0 of 8 glasses");
    expect(texts("accessoryInline")).toBe("0 of 8");
    expect([adds("accessoryCircular"), adds("accessoryRectangular"), adds("accessoryInline")]).toEqual([1, 1, 0]);
  });

  it.each(["sample", "live"] as const)("days since (%s): the trip shows \"in N days\", then \"N days ago\", in the widget and the screen", async (data) => {
    const def = TEMPLATES.find((t) => t.id === "tpl_days_since")!;
    const before = await previewAt(def, Date.UTC(2027, 2, 24, 12), data); // 10 days before the trip
    expect(before.issues).toEqual([]);
    for (const root of [before.snapshots.systemMedium.root, before.screens.counters.root]) {
      const s = JSON.stringify(visible(root));
      expect(s).toContain("in 10 days");
      expect(s).not.toContain("days ago");
    }
    const after = await previewAt(def, Date.UTC(2027, 3, 13, 12), data); // 10 days after
    expect(after.issues).toEqual([]);
    for (const root of [after.snapshots.systemMedium.root, after.screens.counters.root]) {
      const s = JSON.stringify(visible(root));
      expect(s).toContain("10 days ago");
      expect(s).not.toContain("in 10 days");
    }
  });

  it("days since: a reset button for the counter only", async () => {
    const def = TEMPLATES.find((t) => t.id === "tpl_days_since")!;
    expect(def).toBeDefined();
    const before = await previewAt(def, Date.UTC(2027, 2, 24, 12));
    expect(before.issues).toEqual([]);
    const reset = findNodes(before.snapshots.systemSmall.root, (n) => n.change).map((n) => n.change);
    expect(reset).toEqual([expect.objectContaining({ store: "counters", item: "smoke", op: "today", label: "Reset Smoke-free" })]);
    const screenResets = findNodes(before.screens.counters.root, (n) => n.change && !n.hidden).map((n) => n.change.item);
    expect(screenResets).toEqual(["smoke"]);
  });

  it("mood: five mood buttons, a clear button in the screen, and colored days", async () => {
    const def = TEMPLATES.find((t) => t.id === "tpl_mood")!;
    expect(def).toBeDefined();
    const out = await preview(def);
    const ids = ["great", "good", "okay", "low", "bad"];
    for (const root of [out.snapshots.systemSmall.root, out.snapshots.systemMedium.root]) {
      expect(findNodes(root, (n) => n.change).map((n) => n.change.set)).toEqual(ids);
    }
    const screen = findNodes(out.screens.mood.root, (n) => n.change).map((n) => n.change);
    expect(screen.map((c) => c.op)).toEqual(["set", "set", "set", "set", "set", "clear"]);
    expect(screen[0].label).toBe("Log Great for Mood");
    expect(findNodes(out.screens.mood.root, (n) => n.type === "Circle" && n.frame?.width === 18)).toHaveLength(35);
  });

  it("bitcoin: ~24 hourly points, change from first to last", async () => {
    const out = await preview(TEMPLATES.find((t) => t.id === "tpl_crypto")!);
    const { price, change, points } = out.scope.crypto as { price: number; change: number; points: { x: string; y: number }[] };
    expect(price).toBe(44457.44);
    expect(change).toBeCloseTo(44457.44 / 45735.03 - 1, 10);
    expect(points).toHaveLength(24);
    expect(new Set(points.map((p) => p.x)).size).toBe(24);
    expect(out.snapshots.systemMedium).toBeDefined();
  });
});
