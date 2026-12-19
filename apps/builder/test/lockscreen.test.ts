// Lock Screen sizes in the builder (S4): the size tabs, the tinted preview, the starting layouts, the inline editor,
// the Soft backdrop toggle and the help line.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  ACCESSORY_RECTANGLE_RADIUS, familyFrame, familySize, isAccessoryFamily, REFERENCE_DEVICES, validateResolvedLayout,
  WIDGET_CONTENT_MARGIN, WIDGET_CORNER_RADIUS, type Family, type Node, type Snapshot, type WidgetDefinition,
} from "@widgfred/schema";
import { DefinitionSettings } from "../src/editor/DefinitionSettings.tsx";
import { FamilyTabs, thumbScale } from "../src/editor/FamilyTabs.tsx";
import { Palette } from "../src/editor/LayerTree.tsx";
import { PreviewPane } from "../src/editor/PreviewPane.tsx";
import { dataPaletteFor, FAMILY_GROUPS, FAMILY_NAMES, LOCK_SCREEN_HELP, paletteFor } from "../src/editor/nodeSpec.ts";
import { WidgetPreview } from "../src/preview/index.ts";
import { addFamily, hasBackdropSize, setLockScreenBackground, starterLayout } from "../src/lib/definition.ts";
import { blankDefinition } from "../src/editor/nodeSpec.ts";

const html = (el: Parameters<typeof renderToString>[0]) => renderToString(el).replace(/<!-- -->/g, "");
const base = (): WidgetDefinition => ({ id: "wd_1", ...blankDefinition() });
const withFamilies = (...fs: Family[]): WidgetDefinition => {
  let d = base();
  for (const f of fs) d = addFamily(d, f, "systemSmall");
  return d;
};

describe("size tabs", () => {
  it("group the sizes: Home Screen first, then Lock Screen with Round, Rectangle and One line", () => {
    expect(FAMILY_GROUPS.map((g) => g.name)).toEqual(["Home Screen", "Lock Screen"]);
    expect(FAMILY_GROUPS[0]!.families).toEqual(["systemSmall", "systemMedium", "systemLarge"]);
    expect(FAMILY_GROUPS[1]!.families.map((f) => FAMILY_NAMES[f])).toEqual(["Round", "Rectangle", "One line"]);
  });
  const tabs = (d: WidgetDefinition, family: Family | null = "systemSmall") =>
    html(createElement(FamilyTabs, { def: d, family, onSelect: () => {}, onAdd: () => {}, onRemove: () => {} }));
  it("show the Lock Screen group after the Home Screen group once a Lock Screen size exists", () => {
    const out = tabs(withFamilies("systemMedium", "accessoryCircular", "accessoryInline"));
    for (const label of ["Home Screen", "Lock Screen", "Small", "Medium", "Round", "One line"]) expect(out).toContain(label);
    expect(out.indexOf("Home Screen")).toBeLessThan(out.indexOf("Small"));
    expect(out.indexOf("Medium")).toBeLessThan(out.indexOf("Lock Screen"));
    expect(out.indexOf("Lock Screen")).toBeLessThan(out.indexOf("Round"));
    expect(out.indexOf("Round")).toBeLessThan(out.indexOf("One line"));
    expect(out).not.toContain(">Rectangle<"); // not added
  });
  it("leave the Home Screen only bar as it was", () => {
    const out = tabs(withFamilies("systemMedium"));
    expect(out).not.toContain("Lock Screen");
    expect(out).not.toContain("tab-group");
  });
  it("thumbnails of the Lock Screen sizes fit the box with one factor of their own", () => {
    const lock = FAMILY_GROUPS[1]!.families;
    const s = thumbScale(lock);
    for (const f of lock) expect(Math.round(familySize(f).width * s)).toBeLessThanOrEqual(84);
    expect(s).toBeGreaterThan(thumbScale());
  });
});

describe("tinted preview", () => {
  const snap = (family: Family, extra: Partial<Snapshot> = {}, root: Node = { type: "Text", text: "3/8" }): Snapshot => ({
    schemaVersion: 1, definitionId: "wd_t", version: 1, family, generatedAt: "", hash: "", nextRefresh: "", root, ...extra,
  });
  const out = (s: Snapshot, deviceId = "iphone-6.1", appearance: "light" | "dark" = "light") =>
    html(createElement(WidgetPreview, { snapshot: s, deviceId, appearance }));

  it("draws each Lock Screen family at the reference size of every device", () => {
    for (const d of REFERENCE_DEVICES) {
      for (const f of ["accessoryCircular", "accessoryRectangular", "accessoryInline"] as const) {
        const { width, height } = familySize(f, d.id);
        expect(out(snap(f), d.id)).toContain(`width:${width}px;height:${height}px`);
      }
    }
  });
  it("uses the family's margin and shape instead of the 16 pt margin and 22 pt corner", () => {
    const circle = out(snap("accessoryCircular"));
    expect(familyFrame("accessoryCircular")).toMatchObject({ margin: 0, shape: "circle" });
    expect(circle).toContain("padding:0");
    expect(circle).toContain("border-radius:50%");
    const rect = out(snap("accessoryRectangular"));
    expect(rect).toContain("padding:0");
    expect(rect).toContain(`border-radius:${ACCESSORY_RECTANGLE_RADIUS}px`);
    expect(ACCESSORY_RECTANGLE_RADIUS).toBe(12);
    const inline = out(snap("accessoryInline"));
    expect(inline).toContain("padding:0");
    expect(inline).toContain("border-radius:0");
    for (const o of [circle, rect, inline]) {
      expect(o).not.toContain(`padding:${WIDGET_CONTENT_MARGIN}px`);
      expect(o).not.toContain(`border-radius:${WIDGET_CORNER_RADIUS}px`);
    }
  });
  it("shows them on a dark wallpaper in one tint, whatever the appearance", () => {
    for (const appearance of ["light", "dark"] as const) {
      const o = out(snap("accessoryRectangular"), "iphone-6.1", appearance);
      expect(o).toContain("wf-wallpaper");
      expect(o).toContain("grayscale(1)");
      expect(o).toContain("color-scheme:dark");
    }
  });
  it("leaves the Home Screen previews as they were", () => {
    for (const f of ["systemSmall", "systemMedium", "systemLarge"] as const) {
      const o = out(snap(f));
      expect(o).toContain("padding:16px");
      expect(o).toContain("border-radius:22px");
      expect(o).toContain("color-scheme:light");
      expect(o).not.toMatch(/wf-wallpaper|wf-tint|wf-backdrop|grayscale/);
    }
    expect(out(snap("systemSmall", { fullBleed: true }))).toContain("padding:0");
  });
  it("draws the soft backdrop in round and rectangle sizes unless it is off, never in one line", () => {
    for (const f of ["accessoryCircular", "accessoryRectangular"] as const) {
      expect(out(snap(f))).toContain("wf-backdrop"); // missing means on
      expect(out(snap(f, { lockScreenBackground: true }))).toContain("wf-backdrop");
      expect(out(snap(f, { lockScreenBackground: false }))).not.toContain("wf-backdrop");
    }
    expect(out(snap("accessoryInline"))).not.toContain("wf-backdrop");
    expect(out(snap("accessoryInline", { lockScreenBackground: true }))).not.toContain("wf-backdrop");
  });
  it("the backdrop is a circle or a rounded rectangle of the family's shape", () => {
    expect(/<div class="wf-backdrop"[^>]*>/.exec(out(snap("accessoryCircular")))![0]).toContain("border-radius:50%");
    expect(/<div class="wf-backdrop"[^>]*>/.exec(out(snap("accessoryRectangular")))![0]).toContain("border-radius:12px");
  });
});

describe("starting layouts", () => {
  const errors = (f: Family, def: WidgetDefinition) => validateResolvedLayout(f, def.families[f]).filter((i) => i.level === "error");
  const rootOf = (f: Family) => starterLayout(f).root;

  it("circular starts with a gauge", () => {
    expect(rootOf("accessoryCircular").type).toBe("Gauge");
  });
  it("rectangular starts with an icon, a title and a value", () => {
    const root = rootOf("accessoryRectangular");
    expect(root.type).toBe("VStack");
    const types = JSON.stringify(root).match(/"type":"(\w+)"/g)!.map((t) => t.slice(8, -1));
    expect(types.filter((t) => t === "Icon")).toHaveLength(1);
    expect(types.filter((t) => t === "Text")).toHaveLength(2);
  });
  it("inline starts with a row of an icon and a text", () => {
    const root = rootOf("accessoryInline") as { type: string; children: { type: string }[] };
    expect(root.type).toBe("HStack");
    expect(root.children.map((c) => c.type)).toEqual(["Icon", "Text"]);
  });
  it.each(["accessoryCircular", "accessoryRectangular", "accessoryInline"] as const)("%s: adding it ignores the copy and validates with no errors", (f) => {
    const next = addFamily(withFamilies("systemMedium"), f, "systemMedium");
    expect(next.families[f]).toEqual(starterLayout(f));
    expect(next.families[f]).not.toEqual(next.families.systemMedium);
    expect(errors(f, next)).toEqual([]);
    expect(validateResolvedLayout(f, next.families[f])).toEqual([]);
  });
  it("hands out a fresh layout each time", () => {
    expect(starterLayout("accessoryCircular")).not.toBe(starterLayout("accessoryCircular"));
  });
  it("Home Screen sizes still start as a copy", () => {
    const d = addFamily(base(), "systemMedium", "systemSmall");
    expect(d.families.systemMedium).toEqual(d.families.systemSmall);
  });
});

describe("inline editor", () => {
  const labels = (family: Family) => paletteFor(false, family).map((p) => p.type);
  it("offers only an icon and a text", () => {
    expect(labels("accessoryInline")).toEqual(["Text", "Icon"]);
    const out = html(createElement(Palette, {
      palette: paletteFor(false, "accessoryInline"), dataPalette: dataPaletteFor("accessoryInline"), target: "inside HStack",
      onAdd: () => {}, onAddList: () => {}, close: () => {},
    }));
    expect(out).toContain("<span>Text</span>");
    expect(out).toContain("<span>Icon</span>");
    for (const other of ["Column", "Row", "Gauge", "Circle", "List", "Chart"]) expect(out).not.toContain(`<span>${other}</span>`);
  });
  it("leaves every other size with the full menu", () => {
    for (const f of ["systemSmall", "accessoryCircular", "accessoryRectangular"] as const) {
      expect(paletteFor(false, f)).toBe(paletteFor(false));
      expect(dataPaletteFor(f)).toHaveLength(1);
    }
    expect(dataPaletteFor("accessoryInline")).toEqual([]);
    expect(paletteFor(true, undefined).some((p) => p.type === "ScrollView")).toBe(true);
  });
});

describe("Soft backdrop toggle", () => {
  const settings = (d: WidgetDefinition) => html(createElement(DefinitionSettings, { def: d, sources: [], onChange: () => {} }));
  it("shows only when the widget has a round or rectangle size", () => {
    expect(settings(base())).not.toContain("Soft backdrop");
    expect(settings(withFamilies("accessoryInline"))).not.toContain("Soft backdrop");
    expect(settings(withFamilies("accessoryCircular"))).toContain("Soft backdrop");
    expect(settings(withFamilies("accessoryRectangular"))).toContain("Soft backdrop");
    expect(hasBackdropSize(withFamilies("accessoryInline"))).toBe(false);
    expect(hasBackdropSize(withFamilies("accessoryCircular"))).toBe(true);
  });
  it("is on when the field is missing or true, off when false", () => {
    const sw = (d: WidgetDefinition) => /<button[^>]*role="switch"[^>]*aria-label="Soft backdrop"[^>]*>/.exec(settings(d))![0];
    const d = withFamilies("accessoryCircular");
    expect(sw(d)).toContain('aria-checked="true"');
    expect(sw({ ...d, lockScreenBackground: true })).toContain('aria-checked="true"');
    expect(sw({ ...d, lockScreenBackground: false })).toContain('aria-checked="false"');
  });
  it("writes false when switched off, and removes the field when switched on", () => {
    const d = withFamilies("accessoryCircular");
    const off = setLockScreenBackground(d, false);
    expect(off.lockScreenBackground).toBe(false);
    const on = setLockScreenBackground(off, true);
    expect("lockScreenBackground" in on).toBe(false);
    expect(on).toEqual(d);
  });
});

describe("Lock Screen help line", () => {
  it("has the exact text", () => expect(LOCK_SCREEN_HELP).toBe("The Lock Screen shows widgets in one color."));
  const pane = (d: WidgetDefinition, family: Family) =>
    html(createElement(PreviewPane, {
      def: d, family, prefs: { deviceId: "iphone-6.1", appearance: "light", data: "sample", zoom: 1, view: "selected", mode: "select", debug: false },
      onPrefs: () => {}, issues: [], loading: false, selectedPointer: "", onSelectFamily: () => {}, onAddFamily: () => {},
      onRemoveFamily: () => {}, onSelectPath: () => {}, onSelectIssue: () => {}, onReload: () => {},
    } as unknown as Parameters<typeof PreviewPane>[0]));
  it("shows under the preview of a Lock Screen size, not of a Home Screen size", () => {
    const d = withFamilies("accessoryInline");
    expect(pane(d, "accessoryInline")).toContain(LOCK_SCREEN_HELP);
    expect(pane(d, "systemSmall")).not.toContain(LOCK_SCREEN_HELP);
  });
  it("covers every Lock Screen family", () => {
    for (const f of ["accessoryCircular", "accessoryRectangular", "accessoryInline"] as const) {
      expect(isAccessoryFamily(f)).toBe(true);
      expect(pane(withFamilies(f), f)).toContain(LOCK_SCREEN_HELP);
    }
  });
});
