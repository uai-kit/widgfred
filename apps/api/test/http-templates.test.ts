import { FAMILIES, TEMPLATES, type WidgetDefinition } from "@widgfred/schema";
import { describe, expect, it } from "vitest";
import { makeHarness } from "./helpers.ts";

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
