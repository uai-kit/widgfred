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

  // The system secondary/orange/green colors are below 4.5:1 on white, like in the news reader; nothing else may warn.
  it.each(["tpl_weather", "tpl_hn_reader", "tpl_crypto"])("%s: the only warnings are contrast hints", async (id) => {
    const out = await preview(TEMPLATES.find((t) => t.id === id)!);
    expect(out.issues.filter((i) => !(i.level === "warning" && i.message.startsWith("low contrast")))).toEqual([]);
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
