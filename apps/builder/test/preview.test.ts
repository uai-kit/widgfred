import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import * as lucide from "lucide-react";
import { ICONS, REFERENCE_DEVICES, SnapshotSchema, TEMPLATES, type Node, type Snapshot } from "@widgfred/schema";
import { describe, expect, it } from "vitest";
import { ICON_COMPONENTS, NodeView, WidgetPreview, arcPath, chartGeometry } from "../src/preview/index.ts";
import { flexItemStyle, gaugeFraction, paddingCss } from "../src/preview/style.ts";

const dir = join(import.meta.dirname, "..", "..", "..", "packages", "schema", "fixtures", "snapshots");
const fixtures = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => [f, JSON.parse(readFileSync(join(dir, f), "utf8")) as Snapshot] as const);

function collect(node: Node, out: Node[] = []): Node[] {
  out.push(node);
  if ("children" in node) node.children.forEach((c) => collect(c, out));
  return out;
}

describe("icon map", () => {
  it.each(ICONS.map((i) => [i.name, i.lucide] as const))("%s → %s is a lucide component", (name, lucideName) => {
    expect((lucide as Record<string, unknown>)[lucideName]).toBeDefined();
    expect(ICON_COMPONENTS[name]).toBe((lucide as Record<string, unknown>)[lucideName]);
  });
});

describe("golden snapshot fixtures", () => {
  it("are present", () => expect(fixtures.length).toBeGreaterThanOrEqual(3));

  it.each(fixtures)("%s renders with every device and appearance", (_, snapshot) => {
    expect(SnapshotSchema.safeParse(snapshot).success).toBe(true);
    for (const device of REFERENCE_DEVICES) {
      for (const appearance of ["light", "dark"] as const) {
        const html = renderToString(createElement(WidgetPreview, { snapshot, deviceId: device.id, appearance, debug: true, selectedPath: `/families/${snapshot.family}/root` }));
        expect(html).toContain("data-path");
        expect(html).toContain(`/families/${snapshot.family}/root`);
      }
    }
  });

  it.each(fixtures)("%s: every Icon resolves to a lucide component", (_, snapshot) => {
    const icons = collect(snapshot.root).filter((n) => n.type === "Icon");
    for (const icon of icons) {
      expect(ICON_COMPONENTS[(icon as Extract<Node, { type: "Icon" }>).name]).toBeDefined();
    }
  });

  it("the kitchen sink exercises every node type", () => {
    const sink = fixtures.find(([f]) => f.includes("kitchen"))![1];
    const types = new Set(collect(sink.root).map((n) => n.type));
    for (const t of ["VStack", "HStack", "ZStack", "Spacer", "Divider", "Text", "Icon", "Gauge", "Progress", "Chart", "Rectangle", "RoundedRectangle", "Circle", "Capsule"]) {
      expect(types.has(t as Node["type"])).toBe(true);
    }
  });
});

describe("renderer output", () => {
  const snap = (root: Node, extra: Partial<Snapshot> = {}): Snapshot => ({
    schemaVersion: 1, definitionId: "wd_t", version: 1, family: "systemSmall", generatedAt: "", hash: "", nextRefresh: "", root, ...extra,
  });
  const html = (s: Snapshot, props = {}) => renderToString(createElement(WidgetPreview, { snapshot: s, deviceId: "iphone-6.1", appearance: "light", ...props }));

  it("uses the family point size 1:1", () => {
    expect(html(snap({ type: "Spacer" }))).toContain("width:158px;height:158px");
    expect(html(snap({ type: "Spacer" }, { family: "systemMedium" }))).toContain("width:338px;height:158px");
  });
  it("applies the content margin unless fullBleed", () => {
    expect(html(snap({ type: "Spacer" }))).toContain("padding:16px");
    expect(html(snap({ type: "Spacer" }, { fullBleed: true }))).toContain("padding:0");
  });
  it("hidden nodes render nothing visible", () => {
    const out = html(snap({ type: "VStack", children: [{ type: "Text", text: "secret", hidden: true }] }));
    expect(out).not.toContain(">secret<");
  });
  it("unknown icons do not throw", () => {
    expect(() => html(snap({ type: "Icon", name: "does-not-exist" }))).not.toThrow();
  });
  it("renders live dates", () => {
    const out = html(snap({ type: "Text", date: new Date(Date.now() + 125_000).toISOString(), dateStyle: "timer" }));
    expect(out).toMatch(/>[12]:\d\d</);
  });
  it("only outlines privacy nodes in debug mode", () => {
    const s = snap({ type: "Text", text: "1", privacy: true });
    expect(html(s)).not.toContain("dashed");
    expect(html(s, { debug: true })).toContain("dashed");
  });
  it("renders templates' shapes of data without throwing for chart edge cases", () => {
    expect(() => html(snap({ type: "Chart", chart: "bar", data: [] }))).not.toThrow();
    expect(() => html(snap({ type: "Chart", chart: "area", data: [{ x: "a", y: 0 }] }))).not.toThrow();
    expect(() => html(snap({ type: "Chart", chart: "line", data: "{{ nope }}" as never }))).not.toThrow();
  });
  it("renders all template families as authored (bindings untouched)", () => {
    for (const t of TEMPLATES) {
      for (const [family, layout] of Object.entries(t.families)) {
        expect(() => html(snap(layout!.root as unknown as Node, { family: family as Snapshot["family"] }))).not.toThrow();
      }
    }
  });
});

describe("style helpers", () => {
  it("expands padding objects (leading/trailing, horizontal/vertical)", () => {
    expect(paddingCss(8)).toEqual({ padding: 8 });
    expect(paddingCss({ horizontal: 8, vertical: 4 })).toEqual({ padding: "4px 8px 4px 8px" });
    expect(paddingCss({ top: 1, leading: 2 })).toEqual({ padding: "1px 0px 0px 2px" });
  });
  it("computes gauge fractions", () => {
    expect(gaugeFraction(30, 0, 50)).toBeCloseTo(0.6);
    expect(gaugeFraction(5, 0, 1)).toBe(1);
    expect(gaugeFraction(0.5, undefined, undefined)).toBe(0.5);
  });
  it("stretches along the parent's axis", () => {
    expect(flexItemStyle("row", true, false)).toMatchObject({ flex: "1 1 auto" });
    expect(flexItemStyle("row", false, true)).toEqual({ alignSelf: "stretch" });
    expect(flexItemStyle("column", false, true, true)).toMatchObject({ flex: "1 1 0px" });
  });
  it("builds chart and arc geometry", () => {
    const g = chartGeometry([{ x: "a", y: 1 }, { x: "b", y: 3 }]);
    expect(g.bars).toHaveLength(2);
    expect(g.bars[1]!.h).toBeGreaterThan(g.bars[0]!.h);
    expect(g.line.startsWith("M")).toBe(true);
    expect(arcPath(0.5)).toMatch(/^M [\d.]+ [\d.]+ A 40 40 0 0 1/);
    expect(arcPath(1)).toContain(" 1 1 ");
  });
});

describe("a framed stack with a Spacer fills its frame (as in SwiftUI)", () => {
  const render = (node: Node) => renderToString(createElement(NodeView, { node, path: "/r", axis: "column" }));
  const innerOf = (html: string) => html.match(/<div data-path="\/r"[^>]*>(<div style="[^"]*")/)?.[1] ?? "";
  it("HStack with a Spacer grows across its frame", () => {
    const row = { type: "HStack", frame: { maxWidth: "infinity" }, children: [{ type: "Text", text: "a" }, { type: "Spacer" }, { type: "Text", text: "1" }] } as unknown as Node;
    expect(innerOf(render(row))).toMatch(/flex:1 1 auto/);
  });
  it("VStack with a Spacer grows down its frame", () => {
    const col = { type: "VStack", frame: { maxHeight: "infinity" }, children: [{ type: "Text", text: "a" }, { type: "Spacer" }] } as unknown as Node;
    expect(innerOf(render(col))).toMatch(/align-self:stretch/);
  });
  it("flexibility comes up from a nested stack holding a Spacer", () => {
    const col = { type: "VStack", frame: { maxWidth: "infinity" }, children: [{ type: "HStack", children: [{ type: "Text", text: "a" }, { type: "Spacer" }] }] } as unknown as Node;
    expect(innerOf(render(col))).toMatch(/flex:1 1 auto/);
  });
  it("a hidden Spacer doesn't count", () => {
    const row = { type: "HStack", frame: { maxWidth: "infinity" }, children: [{ type: "Text", text: "a" }, { type: "Spacer", hidden: true }] } as unknown as Node;
    expect(innerOf(render(row))).not.toMatch(/flex:1 1 auto/);
  });
  it("an unframed stack holding a Spacer also grows in its parent, so the Spacer pushes", () => {
    const row = { type: "HStack", children: [{ type: "Text", text: "a" }, { type: "Spacer" }, { type: "Text", text: "1" }] } as unknown as Node;
    expect(render(row)).toMatch(/^<div data-path="\/r"[^>]*style="[^"]*align-self:stretch/); // column parent: stretch across
  });
  it("a stack with missing children doesn't crash the preview", () => {
    expect(() => render({ type: "VStack", frame: { maxWidth: "infinity" } } as unknown as Node)).not.toThrow();
    expect(() => render({ type: "HStack" } as unknown as Node)).not.toThrow();
  });
  it("a framed ZStack tile fills its frame, so the shape behind the icon is the whole tile", () => {
    const tile = { type: "ZStack", frame: { width: 26, height: 26 }, children: [{ type: "RoundedRectangle", radius: 7, fill: "green" }, { type: "Icon", name: "star", size: 13 }] } as unknown as Node;
    expect(innerOf(render(tile))).toMatch(/flex:1 1 auto/);
    expect(innerOf(render(tile))).toMatch(/align-self:stretch/);
  });
  it("a stack holding a child that wants all the height (maxHeight infinity) grows down its frame", () => {
    const col = { type: "VStack", frame: { maxWidth: "infinity", maxHeight: "infinity" }, children: [{ type: "Text", text: "a" }, { type: "Heatmap", values: [1, 0], frame: { maxWidth: "infinity", maxHeight: "infinity" } }] } as unknown as Node;
    expect(innerOf(render(col))).toMatch(/align-self:stretch/);
  });
  it("a child with a fixed size on an axis doesn't make its stack flexible on that axis", () => {
    const col = { type: "VStack", frame: { maxWidth: "infinity", maxHeight: "infinity" }, children: [{ type: "Rectangle", fill: "green", frame: { width: 10, height: 8 } }] } as unknown as Node;
    expect(innerOf(render(col))).not.toMatch(/align-self:stretch|flex:1 1 auto/);
  });
  it("a stack without a Spacer keeps its content size", () => {
    const row = { type: "HStack", frame: { maxWidth: "infinity" }, children: [{ type: "Text", text: "a" }] } as unknown as Node;
    expect(innerOf(render(row))).not.toMatch(/flex:1 1 auto/);
  });
});

describe("in a row, short text keeps its width and long text truncates first (as in SwiftUI)", () => {
  const render = (node: Node) => renderToString(createElement(NodeView, { node, path: "/r", axis: "row" }));
  const shrinkOf = (text: string) => Number(render({ type: "Text", text, lineLimit: 1 } as unknown as Node).match(/flex-shrink:(\d+(?:\.\d+)?)/)?.[1] ?? 1);
  it("a short value barely shrinks next to a long title, but short labels alone can still compress", () => {
    expect(shrinkOf("1525")).toBeGreaterThan(0); // never 0: a row of short labels must still fit, as in SwiftUI
    expect(shrinkOf("1525")).toBeLessThanOrEqual(0.05);
    expect(shrinkOf("123456789012")).toBeLessThanOrEqual(0.05);
    expect(shrinkOf("1234567890123")).toBe(1);
    expect(shrinkOf("Bill C-22's passage is a generational mistake")).toBe(1);
  });
});
