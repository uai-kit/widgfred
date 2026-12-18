// Render smoke tests for the editor UI (no DOM available: renderToString) and checks that what the
// editor produces is valid against the schema.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { AuthoredNodeSchema, TEMPLATES, WidgetDefinitionSchema, type Snapshot, type WidgetDefinition } from "@widgfred/schema";
import { describe, expect, it } from "vitest";
import { ColorField, FrameEditor, IconPicker, NumInput, PaddingEditor, resolvePadding } from "../src/editor/controls.tsx";
import { DefinitionSettings } from "../src/editor/DefinitionSettings.tsx";
import { FamilyTabs } from "../src/editor/FamilyTabs.tsx";
import { SourceModal } from "../src/editor/SourceModal.tsx";
import { LayerTree } from "../src/editor/LayerTree.tsx";
import { blankDefinition, COMMON_FLAGS, defaultNode, fieldsFor, PALETTE } from "../src/editor/nodeSpec.ts";
import { PreviewPane } from "../src/editor/PreviewPane.tsx";
import { PropertyPanel } from "../src/editor/PropertyPanel.tsx";
import { flattenScope } from "../src/lib/scope.ts";
import { flexItemStyle } from "../src/preview/style.ts";
import { parseRoute } from "../src/App.tsx";

const scope = flattenScope({ bookings: { count: 3, hotel: { name: "Mirador" } } });
const ROOT = ["families", "systemSmall", "root"] as const;
const html = (el: Parameters<typeof renderToString>[0]) => renderToString(el).replace(/<!-- -->/g, "");

describe("node defaults", () => {
  it("covers every node type of the schema", () => {
    expect(PALETTE.map((p) => p.type).sort()).toEqual(
      ["Capsule", "Chart", "Circle", "Divider", "Gauge", "HStack", "Heatmap", "Icon", "Progress", "Rectangle", "RoundedRectangle", "Spacer", "Text", "VStack", "ZStack"],
    );
  });
  it.each(PALETTE.map((p) => p.type))("%s default is a valid authored node", (type) => {
    const r = AuthoredNodeSchema.safeParse(defaultNode(type));
    expect(r.success ? [] : r.error.issues).toEqual([]);
  });
  it("the blank definition is valid", () => {
    const r = WidgetDefinitionSchema.safeParse({ id: "wd_x", ...blankDefinition() });
    expect(r.success ? [] : r.error.issues).toEqual([]);
  });
  it("every field key of a node type is a prop the schema accepts", () => {
    for (const { type } of PALETTE) {
      const { content, style } = fieldsFor(type);
      const probe: Record<string, unknown> = { ...defaultNode(type) };
      for (const f of [...content, ...style, ...COMMON_FLAGS]) probe[f.key] ??= "{{ x }}";
      const r = AuthoredNodeSchema.safeParse(probe);
      expect(r.success ? [] : r.error.issues.map((i) => `${type}: ${i.message}`)).toEqual([]);
    }
  });
});

describe("property panel", () => {
  it.each(PALETTE.map((p) => p.type))("renders a form for %s", (type) => {
    const out = html(createElement(PropertyPanel, { node: defaultNode(type), path: ROOT, scope, onSet: () => {} }));
    expect(out).toContain("Padding");
    expect(out).toContain("Size (frame)");
    expect(out).toContain("bind");
  });
  it("shows a binding in text mode", () => {
    const out = html(createElement(PropertyPanel, { node: { type: "Gauge", value: "{{ bookings.count }}" }, path: ROOT, scope, onSet: () => {} }));
    expect(out).toContain("{{ bookings.count }}");
    expect(out).toContain("input-bound");
  });
  it("tolerates odd values", () => {
    const node = { type: "Text", text: 5, font: {}, color: 12, padding: "x", frame: "nope", children: "no" };
    expect(() => html(createElement(PropertyPanel, { node, path: ROOT, scope, onSet: () => {} }))).not.toThrow();
  });
});

describe("controls", () => {
  const noop = () => {};
  it("renders every color mode", () => {
    for (const value of [undefined, "accent", "#FF0000", { light: "#FFFFFF", dark: "black" }, { gradient: "linear", colors: ["red", "blue"], angle: 90 }]) {
      expect(() => html(createElement(ColorField, { value, onChange: noop }))).not.toThrow();
    }
  });
  it("renders the icon picker, padding, frame and number inputs", () => {
    expect(html(createElement(IconPicker, { value: "bed", onChange: noop }))).toContain("bed");
    expect(html(createElement(PaddingEditor, { value: { horizontal: 4 }, onChange: noop }))).toContain("right");
    expect(html(createElement(FrameEditor, { value: { maxWidth: "infinity" }, onChange: noop }))).toContain("fills all space");
    expect(html(createElement(NumInput, { value: 3, onChange: noop }))).toContain('value="3"');
    expect(html(createElement(NumInput, { value: "{{ a }}", onChange: noop }))).toContain("input-bound");
  });
  it("resolves padding shapes", () => {
    expect(resolvePadding({ horizontal: 4, top: 1 })).toEqual({ top: 1, bottom: 0, leading: 4, trailing: 4 });
    expect(resolvePadding(undefined)).toEqual({ top: 0, leading: 0, bottom: 0, trailing: 0 });
  });
});

describe("editor panes", () => {
  // The bookings template (it is no longer first: the news reader is).
  const def: WidgetDefinition = { ...TEMPLATES.find((t) => t.id === "tpl_bookings_today")! };
  it("renders the layer tree", () => {
    const out = html(createElement(LayerTree, {
      definition: def, rootPath: ROOT, selected: ROOT, onSelect: () => {}, onAdd: () => {}, onDelete: () => {}, onMove: () => {}, onDuplicate: () => {},
    }));
    expect(out).toContain("VStack");
    expect(out).toContain("Bookings today");
  });
  it("renders settings with a compact source list, and the parameters in the edit modal", () => {
    const sources = [{ ref: "ds_bookings_today", title: "Bookings today", description: "d", schema: {}, sample: {} }];
    const out = html(createElement(DefinitionSettings, { def, sources, onChange: () => {} }));
    expect(out).toContain("Bookings today");
    expect(out).not.toContain("hotelId"); // no inline form any more
    const modal = html(createElement(SourceModal, {
      mode: { type: "edit", index: 0 }, def, sources, secrets: [], onChange: () => {}, onClose: () => {},
    }));
    expect(modal).toContain("hotelId");
  });
  it("renders family tabs and the preview pane with the disclaimer", () => {
    expect(html(createElement(FamilyTabs, { def, family: "systemSmall", onSelect: () => {}, onAdd: () => {}, onRemove: () => {} }))).toContain("Add size");
    const snap = { schemaVersion: 1, definitionId: "x", version: 1, family: "systemSmall", generatedAt: "", hash: "", nextRefresh: "", root: { type: "Text", text: "hi" } } as Snapshot;
    const out = html(createElement(PreviewPane, {
      def, family: "systemSmall", prefs: { deviceId: "iphone-6.1", appearance: "light", data: "sample", zoom: 1, view: "selected", debug: false },
      onPrefs: () => {}, snapshots: { systemSmall: snap },
      issues: [{ level: "error", path: "/families/systemSmall/root", message: "boom" }, { level: "warning", path: "/families/systemSmall/root", message: "meh" }],
      loading: false, selectedPointer: "/families/systemSmall/root",
      onSelectFamily: () => {}, onAddFamily: () => {}, onRemoveFamily: () => {}, onSelectPath: () => {}, onSelectIssue: () => {}, onReload: () => {},
    }));
    expect(out).toContain("Approximation — the device is the source of truth.");
    expect(out).toContain("Sample data");
    expect(out).toContain("1 error");
    expect(out).toContain("1 warning");
    expect(out).toContain(">hi<");
  });
});

describe("misc", () => {
  it("ZStack children share one grid cell", () => {
    expect(flexItemStyle("stack", false, false)).toEqual({ gridArea: "1 / 1" });
    expect(flexItemStyle("stack", true, true)).toMatchObject({ justifySelf: "stretch", alignSelf: "stretch" });
  });
  it("parses hash routes", () => {
    expect(parseRoute("")).toEqual({ page: "widgets", id: undefined });
    expect(parseRoute("#/widgets/wd_1")).toEqual({ page: "widgets", id: "wd_1" });
    expect(parseRoute("#/devices")).toEqual({ page: "devices" });
    expect(parseRoute("#/activity")).toEqual({ page: "activity" });
  });
});
