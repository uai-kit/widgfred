import { describe, expect, it } from "vitest";
import { HTTP_LIMITS, ICONS, isHttpSource, TEMPLATES, WidgetDefinitionSchema, type HttpSourceRef } from "../src/index.ts";

const IDS = ["tpl_weather", "tpl_hn_reader", "tpl_crypto"];
const known = new Set(ICONS.map((i) => i.name));

/** Every literal icon name, and every string a binding could yield for `name` (quoted literals inside `{{ }}`). */
function iconNames(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => iconNames(v, out));
  else if (value && typeof value === "object") {
    const node = value as Record<string, unknown>;
    if (node.type === "Icon" && typeof node.name === "string") {
      if (node.name.includes("{{")) for (const m of node.name.matchAll(/'([a-z-]+)'/g)) out.add(m[1]!);
      else out.add(node.name);
    }
    Object.values(node).forEach((v) => iconNames(v, out));
  }
  return out;
}

describe("web API starter templates", () => {
  it("come right after the news reader", () => {
    expect(TEMPLATES.map((t) => t.id).slice(0, 4)).toEqual(["tpl_news_reader", ...IDS]);
  });

  describe.each(IDS)("%s", (id) => {
    const def = TEMPLATES.find((t) => t.id === id)!;
    const source = def.dataSources[0] as HttpSourceRef;

    it("parses with the definition schema", () => {
      const r = WidgetDefinitionSchema.safeParse(def);
      expect(r.success ? [] : r.error.issues).toEqual([]);
    });

    it("has one web API source with limits respected, a sample under 16 KB and an interval refresh", () => {
      expect(def.dataSources).toHaveLength(1);
      expect(isHttpSource(source)).toBe(true);
      expect(source.http.url.length).toBeLessThanOrEqual(HTTP_LIMITS.urlLength);
      expect(source.http.url).toMatch(/^https:\/\//);
      expect(source.http.transform!.length).toBeLessThanOrEqual(HTTP_LIMITS.transformLength);
      expect(source.sample).toBeDefined();
      expect(JSON.stringify(source.sample).length).toBeLessThan(16 * 1024);
      expect(def.refresh.mode).toBe("interval");
      expect(def.description!.endsWith(".")).toBe(true);
    });

    it("uses only icons that exist", () => {
      const names = iconNames(def);
      expect(names.size).toBeGreaterThan(0);
      expect([...names].filter((n) => !known.has(n))).toEqual([]);
    });
  });

  it("weather: small + medium, forecast screen with a 7-day repeat, opened by tapping the widget", () => {
    const def = TEMPLATES.find((t) => t.id === "tpl_weather")!;
    expect(Object.keys(def.families).sort()).toEqual(["systemMedium", "systemSmall"]);
    expect(Object.keys(def.screens!)).toEqual(["forecast"]);
    expect(JSON.stringify(def.families.systemSmall)).toContain('"screen":"forecast"');
    expect(JSON.stringify(def.screens!.forecast)).toContain('"items":"{{ weather.days }}"');
  });

  it("hacker news: medium + large lists open the story screen with { id }", () => {
    const def = TEMPLATES.find((t) => t.id === "tpl_hn_reader")!;
    expect(Object.keys(def.families).sort()).toEqual(["systemLarge", "systemMedium"]);
    for (const family of Object.values(def.families)) {
      expect(JSON.stringify(family)).toContain('"open":{"screen":"story","params":{"id":"{{ item.id }}"}}');
    }
    expect(Object.keys(def.screens!)).toEqual(["story"]);
  });

  it("bitcoin: small and medium (with a line chart)", () => {
    const def = TEMPLATES.find((t) => t.id === "tpl_crypto")!;
    expect(Object.keys(def.families).sort()).toEqual(["systemMedium", "systemSmall"]);
    expect(JSON.stringify(def.families.systemMedium)).toContain('"chart":"line"');
  });
});
