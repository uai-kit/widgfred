import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AuthoredNodeSchema,
  canonicalJson,
  contrastRatio,
  ICONS,
  ResolvedNode,
  ScreenSnapshotSchema,
  SnapshotSchema,
  TEMPLATES,
  isHttpSource,
  validateResolvedLayout,
  validateResolvedScreen,
  WidgetDefinitionSchema,
} from "../src/index.ts";
import { jsonSchemas } from "../src/export.ts";

const fixturesDir = join(import.meta.dirname, "..", "fixtures", "snapshots");
const fixtures = readdirSync(fixturesDir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => [f, JSON.parse(readFileSync(join(fixturesDir, f), "utf8"))] as const);

describe("golden snapshot fixtures", () => {
  it("exist", () => expect(fixtures.length).toBeGreaterThanOrEqual(3));

  it.each(fixtures)("%s parses as a Snapshot", (_, snap) => {
    const r = SnapshotSchema.safeParse(snap);
    expect(r.success ? [] : r.error.issues).toEqual([]);
  });

  it.each(fixtures)("%s passes layout validation without errors", (_, snap) => {
    const issues = validateResolvedLayout(snap.family, { root: snap.root, background: snap.background, fullBleed: snap.fullBleed });
    expect(issues.filter((i) => i.level === "error")).toEqual([]);
  });

  it("cover every node type", () => {
    const seen = new Set<string>();
    const visit = (n: { type: string; children?: unknown[] }) => {
      seen.add(n.type);
      (n.children as typeof n[] | undefined)?.forEach(visit);
    };
    fixtures.forEach(([, s]) => visit(s.root));
    expect([...seen].sort()).toEqual(
      ["Capsule", "Chart", "Circle", "Divider", "Gauge", "HStack", "Icon", "Progress", "Rectangle",
        "RoundedRectangle", "Spacer", "Text", "VStack", "ZStack"].sort(),
    );
  });
});

describe("golden screen fixtures", () => {
  const dir = join(import.meta.dirname, "..", "fixtures", "screens");
  const screens = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => [f, JSON.parse(readFileSync(join(dir, f), "utf8"))] as const);

  it("exist", () => expect(screens.length).toBeGreaterThanOrEqual(1));

  it.each(screens)("%s parses as a ScreenSnapshot and validates", (_, s) => {
    const r = ScreenSnapshotSchema.safeParse(s);
    expect(r.success ? [] : r.error.issues).toEqual([]);
    const issues = validateResolvedScreen(s.screen, { title: s.title, root: s.root, background: s.background }, [s.screen]);
    expect(issues.filter((i) => i.level === "error")).toEqual([]);
  });
});

describe("web API data sources", () => {
  const base = TEMPLATES[0]!;
  const withSource = (ds: unknown) => ({ ...base, dataSources: [ds] });
  const ok = (ds: unknown) => WidgetDefinitionSchema.safeParse(withSource(ds)).success;

  it("accepts an http source with url, headers, transform and sample", () => {
    expect(ok({
      id: "weather",
      http: { url: "https://api.example.com/v1?q={{ user.name }}", headers: { Authorization: "Bearer {{ secrets.EXAMPLE_KEY }}" }, transform: "{ 't': current.temp }" },
      sample: { current: { temp: 21 } },
    })).toBe(true);
    expect(ok({ id: "w", http: { url: "http://localhost:9000/x" } })).toBe(true);
  });

  it("rejects malformed http sources", () => {
    expect(ok({ id: "w", http: { url: "ftp://x.example/a" } })).toBe(false);
    expect(ok({ id: "w", http: { url: "not a url" } })).toBe(false);
    expect(ok({ id: "w", http: { url: "https://x.example/" + "a".repeat(2100) } })).toBe(false);
    expect(ok({ id: "w", http: { url: "https://x.example", method: "POST" } })).toBe(false);
    expect(ok({ id: "w", http: { url: "https://x.example", headers: { "bad header": "v" } } })).toBe(false);
    expect(ok({ id: "w", ref: "ds_news_top", http: { url: "https://x.example" } })).toBe(false);
    expect(ok({ id: "w", http: { url: "https://x.example" }, params: { a: 1 } })).toBe(false);
  });

  it("caps data sources per definition", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, http: { url: "https://x.example" } }));
    expect(WidgetDefinitionSchema.safeParse({ ...base, dataSources: many(10) }).success).toBe(true);
    expect(WidgetDefinitionSchema.safeParse({ ...base, dataSources: many(11) }).success).toBe(false);
  });

  it("still accepts registered sources", () => {
    expect(ok({ id: "news", ref: "ds_news_top", params: { section: "top" } })).toBe(true);
  });

  it("isHttpSource tells the two kinds apart", () => {
    expect(isHttpSource({ id: "a", http: { url: "https://x.example" } })).toBe(true);
    expect(isHttpSource({ id: "a", ref: "ds_news_top" })).toBe(false);
  });
});

describe("templates", () => {
  it.each(TEMPLATES.map((t) => [t.id, t] as const))("%s is a valid authored definition", (_, t) => {
    const r = WidgetDefinitionSchema.safeParse(t);
    expect(r.success ? [] : r.error.issues).toEqual([]);
  });
});

describe("node schema", () => {
  it("rejects unknown node types and unknown props", () => {
    expect(ResolvedNode.safeParse({ type: "WebView", url: "x" }).success).toBe(false);
    expect(ResolvedNode.safeParse({ type: "Text", text: "a", onTap: "x" }).success).toBe(false);
  });

  it("rejects bindings in resolved trees but accepts them in authored trees", () => {
    const n = { type: "Text", text: "hi", hidden: "{{ $not(x) }}" };
    expect(ResolvedNode.safeParse(n).success).toBe(false);
    expect(AuthoredNodeSchema.safeParse(n).success).toBe(true);
  });

  it("rejects icons outside the curated set", () => {
    expect(ResolvedNode.safeParse({ type: "Icon", name: "not-an-icon" }).success).toBe(false);
    expect(ResolvedNode.safeParse({ type: "Icon", name: ICONS[0]!.name }).success).toBe(true);
  });
});

describe("validation", () => {
  it("errors when a family exceeds the node budget", () => {
    const root = { type: "VStack", children: Array.from({ length: 401 }, () => ({ type: "Spacer" })) };
    const issues = validateResolvedLayout("systemSmall", { root });
    expect(issues.some((i) => i.level === "error" && i.message.includes("budget"))).toBe(true);
  });

  it("warns on low contrast text", () => {
    const issues = validateResolvedLayout("systemSmall", {
      background: "#FFFFFF",
      root: { type: "Text", text: "faint", color: "#EEEEEE", font: "caption" },
    });
    expect(issues).toContainEqual(expect.objectContaining({ level: "warning", path: "/families/systemSmall/root" }));
  });

  it("a translucent shape in a ZStack blends with what's behind it (icon tile: icon over its own color at 25%)", () => {
    const tile = (opacity?: number) => validateResolvedLayout("systemSmall", {
      background: "#161618",
      root: { type: "ZStack", children: [
        { type: "RoundedRectangle", fill: "#34C759", ...(opacity === undefined ? {} : { opacity }) },
        { type: "Icon", name: "star", size: 16, weight: "semibold", color: "#34C759" },
      ] },
    });
    expect(tile(0.25)).toEqual([]); // green over a dark green-tinted tile reads fine
    expect(tile()).toContainEqual(expect.objectContaining({ level: "warning", message: expect.stringContaining("1.00:1") }));
  });

  it("errors on Text without text or date", () => {
    const issues = validateResolvedLayout("systemSmall", { root: { type: "Text" } });
    expect(issues.some((i) => i.level === "error")).toBe(true);
  });

  it("computes WCAG contrast", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 0);
  });
});

describe("canonicalJson", () => {
  it("is independent of key order and drops undefined", () => {
    expect(canonicalJson({ b: 1, a: { d: [1, 2], c: undefined } })).toBe(canonicalJson({ a: { d: [1, 2] }, b: 1 }));
  });
});

describe("JSON Schema export", () => {
  it("produces schemas for definitions and snapshots", () => {
    const s = jsonSchemas();
    expect(Object.keys(s)).toEqual(["widget-definition.schema.json", "snapshot.schema.json"]);
    expect(JSON.stringify(s["snapshot.schema.json"])).toContain("VStack");
  });
});
