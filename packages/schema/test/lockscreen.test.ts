import { describe, expect, it } from "vitest";
import {
  ACCESSORY_FAMILIES,
  FAMILIES,
  familyFrame,
  familySize,
  isAccessoryFamily,
  REFERENCE_DEVICES,
  SnapshotSchema,
  validateResolvedLayout,
  WIDGET_CONTENT_MARGIN,
  WIDGET_CORNER_RADIUS,
  WidgetDefinitionSchema,
  type Family,
} from "../src/index.ts";

const text = { type: "Text", text: "3 of 8" };
const icon = { type: "Icon", name: "drop" };
const errors = (family: Family, root: unknown, extra: Record<string, unknown> = {}) =>
  validateResolvedLayout(family, { root, ...extra }).filter((i) => i.level === "error");

describe("Lock Screen families", () => {
  it("are ordinary families after the Home Screen ones", () => {
    expect(FAMILIES).toEqual(["systemSmall", "systemMedium", "systemLarge", "accessoryCircular", "accessoryRectangular", "accessoryInline"]);
    expect(ACCESSORY_FAMILIES).toEqual(["accessoryCircular", "accessoryRectangular", "accessoryInline"]);
    expect(isAccessoryFamily("accessoryInline")).toBe(true);
    expect(isAccessoryFamily("systemSmall")).toBe(false);
  });

  it("have the HIG point sizes on every reference device", () => {
    const sizes = Object.fromEntries(REFERENCE_DEVICES.map((d) => [d.id, ACCESSORY_FAMILIES.map((f) => familySize(f, d.id))]));
    expect(sizes).toEqual({
      "iphone-6.1": [{ width: 72, height: 72 }, { width: 160, height: 72 }, { width: 234, height: 26 }],
      "iphone-6.7": [{ width: 76, height: 76 }, { width: 172, height: 76 }, { width: 257, height: 26 }],
      "iphone-5.4": [{ width: 72, height: 72 }, { width: 157, height: 72 }, { width: 225, height: 26 }],
    });
  });

  it("have no margin and their own shape; Home Screen sizes keep the 16 pt margin and 22 pt corners", () => {
    expect(familyFrame("accessoryCircular")).toEqual({ margin: 0, shape: "circle" });
    expect(familyFrame("accessoryRectangular")).toEqual({ margin: 0, shape: "roundedRectangle", cornerRadius: 12 });
    expect(familyFrame("accessoryInline")).toEqual({ margin: 0, shape: "none" });
    expect(familyFrame("systemMedium")).toEqual({ margin: WIDGET_CONTENT_MARGIN, shape: "roundedRectangle", cornerRadius: WIDGET_CORNER_RADIUS });
  });

  it("are accepted in definitions, with an optional soft backdrop", () => {
    const def = {
      schemaVersion: 1, id: "wd_1", name: "Water", dataSources: [], lockScreenBackground: false,
      refresh: { mode: "interval", minIntervalMinutes: 15, fallbackIntervalMinutes: 60 },
      families: { accessoryCircular: { root: text }, accessoryRectangular: { root: text }, accessoryInline: { root: text } },
    };
    expect(WidgetDefinitionSchema.safeParse(def).success).toBe(true);
    expect(WidgetDefinitionSchema.safeParse({ ...def, lockScreenBackground: "yes" }).success).toBe(false);
  });

  it("snapshots carry lockScreenBackground", () => {
    const snap = {
      schemaVersion: 1, definitionId: "wd_1", version: 1, family: "accessoryCircular", generatedAt: "x", hash: "h",
      root: text, nextRefresh: "x", lockScreenBackground: true,
    };
    expect(SnapshotSchema.safeParse(snap).success).toBe(true);
  });
});

describe("one-line Lock Screen widget (accessoryInline)", () => {
  const shapeMessage = "The one-line Lock Screen widget shows one icon and one line of text";

  it("accepts a Text, or an HStack of an Icon then a Text", () => {
    expect(errors("accessoryInline", text)).toEqual([]);
    expect(errors("accessoryInline", { type: "HStack", children: [icon, text] })).toEqual([]);
  });

  it.each([
    ["an icon alone", icon],
    ["an empty row", { type: "HStack", children: [] }],
    ["text before the icon", { type: "HStack", children: [text, icon] }],
    ["two texts", { type: "HStack", children: [icon, text, text] }],
    ["a column", { type: "VStack", children: [icon, text] }],
    ["a gauge", { type: "Gauge", value: 0.5 }],
  ])("rejects %s", (_name, root) => {
    expect(errors("accessoryInline", root)).toContainEqual(expect.objectContaining({ message: shapeMessage }));
  });

  it("ignores hidden nodes, as the phone does", () => {
    const hiddenText = { type: "Text", text: "x", hidden: true };
    expect(errors("accessoryInline", { type: "HStack", children: [icon, text, hiddenText] })).toEqual([]);
    expect(errors("accessoryInline", { type: "HStack", children: [{ ...icon, hidden: true }, text] })).toEqual([]);
  });

  it("rejects buttons anywhere in the tree", () => {
    const buttonMessage = "The one-line Lock Screen widget can't have buttons. Tapping it opens the app.";
    const change = { ...text, change: { store: "vals", item: "glasses", add: 1, op: "add", kind: "count", value: 3, itemName: "Glasses", label: "Add 1 to Glasses" } };
    expect(errors("systemSmall", change)).toEqual([]);
    const check = { ...text, check: { list: "habits", item: "walk", done: false } };
    expect(errors("accessoryInline", change)).toContainEqual(expect.objectContaining({ message: buttonMessage }));
    expect(errors("accessoryInline", { type: "HStack", children: [icon, check] })).toContainEqual(expect.objectContaining({ message: buttonMessage }));
    expect(errors("accessoryCircular", change)).toEqual([]);
  });
});

describe("Lock Screen validation", () => {
  it.each(ACCESSORY_FAMILIES)("%s rejects a widget-level background or full bleed", (family) => {
    const root = family === "accessoryInline" ? text : { type: "VStack", children: [text] };
    expect(errors(family, root, { background: "blue" })).toContainEqual(expect.objectContaining({ path: `/families/${family}/background` }));
    expect(errors(family, root, { fullBleed: true })).toContainEqual(expect.objectContaining({ path: `/families/${family}/fullBleed` }));
    expect(errors("systemSmall", root, { background: "blue", fullBleed: true })).toEqual([]);
  });

  it.each(ACCESSORY_FAMILIES)("%s skips contrast checks (the system draws it in one tint)", (family) => {
    const faint = { type: "Text", text: "x", color: "#FFFFFF" };
    expect(validateResolvedLayout(family, { root: faint })).toEqual([]);
    expect(validateResolvedLayout("systemSmall", { root: faint })).toContainEqual(expect.objectContaining({ message: expect.stringContaining("contrast") }));
  });

  it.each(["accessoryCircular", "accessoryRectangular"] as const)("%s warns when several taps open different screens", (family) => {
    const open = (id: string) => ({ type: "Text", text: id, open: { screen: "article", params: { id } } });
    const issues = validateResolvedLayout(family, { root: { type: "VStack", children: [open("a"), open("b")] } }, ["article"]);
    expect(issues).toContainEqual(expect.objectContaining({
      level: "warning", message: "Lock Screen widgets only support a whole-widget tap: only the first `open` is used",
    }));
  });

  it.each(ACCESSORY_FAMILIES)("%s still runs the content checks (a Text needs text, a gauge stays in range)", (family) => {
    expect(errors(family, { type: "Text" })).toContainEqual(expect.objectContaining({ message: "Text needs `text` or `date`" }));
    const gauge = validateResolvedLayout(family, { root: { type: "Gauge", value: 2, min: 0, max: 1 } });
    expect(gauge).toContainEqual(expect.objectContaining({ level: "warning", message: "Gauge value 2 is outside 0…1" }));
  });

  it("keeps node backgrounds and colors", () => {
    const root = { type: "VStack", background: "blue", children: [{ ...text, color: "red" }] };
    expect(errors("accessoryRectangular", root)).toEqual([]);
  });
});
