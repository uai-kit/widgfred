// What the editor knows about each node type: palette entry, default props, and the property form.
import type { AuthoredNode, Family, NodeType, WidgetDefinition } from "@widgfred/schema";

export type FieldKind = "text" | "number" | "select" | "boolean" | "color" | "icon" | "font" | "chartData" | "heatmapData";

export interface FieldSpec {
  key: string;
  label: string;
  kind: FieldKind;
  options?: readonly string[];
  /** Plain-language names for `options` (what is stored is the option itself). */
  optionLabels?: Readonly<Record<string, string>>;
  placeholder?: string;
  help?: string;
  min?: number;
  max?: number;
  step?: number;
  required?: boolean;
}

export const TEXT_STYLES = ["caption2", "caption", "footnote", "subheadline", "callout", "body", "headline", "title3", "title2", "title", "largeTitle"] as const;
export const WEIGHTS = ["ultraLight", "thin", "light", "regular", "medium", "semibold", "bold", "heavy", "black"] as const;
export const DESIGNS = ["default", "rounded", "monospaced", "serif"] as const;
export const H_ALIGN = ["leading", "center", "trailing"] as const;
export const V_ALIGN = ["top", "center", "bottom"] as const;
export const ALIGNMENTS = ["center", "leading", "trailing", "top", "bottom", "topLeading", "topTrailing", "bottomLeading", "bottomTrailing"] as const;
export const DATE_STYLES = ["timer", "relative", "time", "date", "offset"] as const;

export const DATE_STYLE_HELP: Record<string, string> = {
  timer: "Counts down to (or up from) the date, live",
  relative: "“5 min”, updates on its own",
  time: "Clock time, e.g. 9:30 AM",
  date: "Calendar date, e.g. December 18, 2026",
  offset: "Signed distance, e.g. +5 min",
};

export interface PaletteEntry {
  type: NodeType;
  label: string;
  group: "Layout" | "Content" | "Shapes";
  hint: string;
}

export const PALETTE: PaletteEntry[] = [
  { type: "VStack", label: "Column", group: "Layout", hint: "Stacks things top to bottom (VStack)" },
  { type: "HStack", label: "Row", group: "Layout", hint: "Puts things side by side (HStack)" },
  { type: "ZStack", label: "Layers", group: "Layout", hint: "Overlaps things on top of each other (ZStack)" },
  { type: "Spacer", label: "Space", group: "Layout", hint: "Flexible empty space that pushes neighbours apart" },
  { type: "Divider", label: "Line", group: "Layout", hint: "A thin separator line" },
  { type: "Text", label: "Text", group: "Content", hint: "A label, a number, or a live date" },
  { type: "Icon", label: "Icon", group: "Content", hint: "A symbol from the bundled icon set" },
  { type: "Gauge", label: "Gauge", group: "Content", hint: "A ring or bar showing a value between a min and a max" },
  { type: "Progress", label: "Progress bar", group: "Content", hint: "A bar from 0 to 1" },
  { type: "Chart", label: "Chart", group: "Content", hint: "Bars, a line, or an area" },
  { type: "Heatmap", label: "Heatmap", group: "Content", hint: "A grid of squares or dots, one per day, like a habit streak" },
  { type: "Rectangle", label: "Rectangle", group: "Shapes", hint: "A filled rectangle" },
  { type: "RoundedRectangle", label: "Rounded rectangle", group: "Shapes", hint: "A filled rectangle with rounded corners" },
  { type: "Circle", label: "Circle", group: "Shapes", hint: "A filled circle or ellipse" },
  { type: "Capsule", label: "Capsule", group: "Shapes", hint: "A filled pill shape" },
];

/** Not a node type: "List" opens a window that builds a repeating column from the user's data. */
export interface DataPaletteEntry {
  type: "List";
  label: string;
  group: "Data";
  hint: string;
}

export const DATA_PALETTE: DataPaletteEntry[] = [
  { type: "List", label: "List", group: "Data", hint: "Repeats a row for every item in a list from your data" },
];

/** Only offered while editing a screen: widgets can't scroll. */
export const SCREEN_PALETTE: PaletteEntry[] = [
  { type: "ScrollView", label: "Scrolling column", group: "Layout", hint: "A column that scrolls when it is taller than the screen (ScrollView)" },
];

/** The one-line Lock Screen widget shows an icon and a text, nothing else. */
const INLINE_PALETTE: PaletteEntry[] = PALETTE.filter((p) => p.type === "Text" || p.type === "Icon");

/** The palette for the thing being edited: screens also get the scrolling column; the one-line Lock Screen size offers only Text and Icon. */
export function paletteFor(inScreen: boolean, family?: Family | null): PaletteEntry[] {
  if (!inScreen && family === "accessoryInline") return INLINE_PALETTE;
  return inScreen ? [...PALETTE.slice(0, 3), ...SCREEN_PALETTE, ...PALETTE.slice(3)] : PALETTE;
}

/** The Data group of the Add menu: a list needs room for rows, so the one-line Lock Screen size has none. */
export function dataPaletteFor(family?: Family | null): DataPaletteEntry[] {
  return family === "accessoryInline" ? [] : DATA_PALETTE;
}

/** What a new Heatmap shows: five weeks (35 days), done on most of them. */
const HEATMAP_SAMPLE: number[] = [
  1, 1, 0, 1, 1, 1, 0,
  1, 0, 1, 1, 1, 0, 0,
  1, 1, 1, 0, 1, 1, 1,
  0, 1, 1, 1, 1, 0, 1,
  1, 1, 0, 1, 1, 1, 1,
];

const placeholder = (): AuthoredNode => ({ type: "Text", text: "New text", font: "body" });

/** A fresh node with sensible defaults. Containers start with one child so they are visible. */
export function defaultNode(type: NodeType): AuthoredNode {
  switch (type) {
    case "VStack": return { type, align: "leading", spacing: 4, children: [placeholder()] };
    case "HStack": return { type, align: "center", spacing: 6, children: [placeholder()] };
    case "ScrollView": return { type, align: "leading", spacing: 12, padding: 20, children: [placeholder()] };
    case "ZStack": return { type, align: "center", children: [placeholder()] };
    case "Spacer": return { type };
    case "Divider": return { type };
    case "Text": return { type, text: "New text", font: "body" };
    case "Icon": return { type, name: "star", size: 18, color: "accent" };
    case "Gauge": return { type, value: 0.6, style: "circular", currentValueLabel: "60%", label: "Label", color: "accent" };
    case "Progress": return { type, value: 0.6, label: "Progress", color: "accent" };
    case "Chart":
      return {
        type, chart: "bar", color: "accent", showAxis: true,
        data: [{ x: "Mon", y: 3 }, { x: "Tue", y: 5 }, { x: "Wed", y: 2 }, { x: "Thu", y: 6 }],
        frame: { maxWidth: "infinity", height: 60 },
      };
    case "Heatmap":
      return { type, values: HEATMAP_SAMPLE, rows: 7, color: "green", shape: "square", spacing: 2, frame: { maxWidth: "infinity", height: 60 } };
    case "Rectangle": return { type, fill: "accent", frame: { height: 8 } };
    case "RoundedRectangle": return { type, fill: "accent", radius: 8, frame: { height: 24 } };
    case "Circle": return { type, fill: "accent", frame: { width: 16, height: 16 } };
    case "Capsule": return { type, fill: "accent", frame: { width: 40, height: 10 } };
  }
}

const NODE_FIELDS: Record<NodeType, { content: FieldSpec[]; style?: FieldSpec[] }> = {
  VStack: {
    content: [
      { key: "align", label: "Align children", kind: "select", options: H_ALIGN },
      { key: "spacing", label: "Spacing", kind: "number", min: 0 },
    ],
  },
  HStack: {
    content: [
      { key: "align", label: "Align children", kind: "select", options: V_ALIGN },
      { key: "spacing", label: "Spacing", kind: "number", min: 0 },
    ],
  },
  ScrollView: {
    content: [
      { key: "align", label: "Align children", kind: "select", options: H_ALIGN },
      { key: "spacing", label: "Spacing", kind: "number", min: 0 },
    ],
  },
  ZStack: { content: [{ key: "align", label: "Align children", kind: "select", options: ALIGNMENTS }] },
  Spacer: { content: [{ key: "minLength", label: "Minimum length", kind: "number", min: 0 }] },
  Divider: { content: [{ key: "color", label: "Color", kind: "color" }] },
  Text: {
    content: [
      { key: "text", label: "Text", kind: "text", placeholder: "Type text or {{ bind }} data", help: "Use {{ … }} to show live data." },
      { key: "date", label: "Date (live)", kind: "text", placeholder: "2026-12-18T09:30:00Z or {{ … }}", help: "Shows a live date instead of the text above." },
      { key: "dateStyle", label: "Date style", kind: "select", options: DATE_STYLES },
    ],
    style: [
      { key: "font", label: "Size", kind: "font" },
      { key: "weight", label: "Weight", kind: "select", options: WEIGHTS },
      { key: "design", label: "Font design", kind: "select", options: DESIGNS },
      { key: "color", label: "Color", kind: "color" },
      { key: "lineLimit", label: "Max lines", kind: "number", min: 1, step: 1 },
      { key: "minScale", label: "Shrink to fit (min scale)", kind: "number", min: 0.1, max: 1, step: 0.05, help: "0.5 lets the text shrink to half its size." },
      { key: "multilineAlign", label: "Multi-line alignment", kind: "select", options: H_ALIGN },
      { key: "monospacedDigit", label: "Fixed-width digits", kind: "boolean" },
      { key: "contentTransition", label: "Change animation", kind: "select", options: ["numericText", "opacity"] },
    ],
  },
  Icon: {
    content: [{ key: "name", label: "Icon", kind: "icon", required: true }],
    style: [
      { key: "size", label: "Size", kind: "number", min: 6 },
      { key: "weight", label: "Weight", kind: "select", options: WEIGHTS },
      { key: "color", label: "Color", kind: "color" },
    ],
  },
  Gauge: {
    content: [
      { key: "value", label: "Value", kind: "number", required: true, step: 0.01 },
      { key: "min", label: "Min", kind: "number" },
      { key: "max", label: "Max", kind: "number" },
      { key: "label", label: "Label", kind: "text" },
      { key: "currentValueLabel", label: "Value label", kind: "text" },
      { key: "style", label: "Style", kind: "select", options: ["circular", "linear"] },
    ],
    style: [{ key: "color", label: "Color", kind: "color" }],
  },
  Progress: {
    content: [
      { key: "value", label: "Value (0 to 1)", kind: "number", required: true, min: 0, max: 1, step: 0.05 },
      { key: "label", label: "Label", kind: "text" },
    ],
    style: [{ key: "color", label: "Color", kind: "color" }],
  },
  Chart: {
    content: [
      { key: "chart", label: "Chart type", kind: "select", options: ["bar", "line", "area"], required: true },
      { key: "data", label: "Data", kind: "chartData", required: true, help: "A {{ binding }} that returns a list of {x, y}, or a JSON list." },
      { key: "showAxis", label: "Show axis labels", kind: "boolean" },
    ],
    style: [{ key: "color", label: "Color", kind: "color" }],
  },
  Heatmap: {
    content: [
      {
        key: "values", label: "Values", kind: "heatmapData", required: true,
        help: "One entry per day, oldest first: 1 (or true) is done, 0 (or false) is not. Bind a list like {{ item.days.done }}, or type a list like [1, 0, 1].",
      },
      { key: "rows", label: "Rows", kind: "number", min: 1, max: 14, step: 1, help: "7 rows gives one column per week." },
    ],
    style: [
      { key: "color", label: "Color", kind: "color" },
      { key: "emptyColor", label: "Empty color", kind: "color", help: "Days that aren’t done. Default: the color, faded." },
      { key: "shape", label: "Shape", kind: "select", options: ["square", "circle"], optionLabels: { square: "Squares", circle: "Dots" } },
      { key: "spacing", label: "Spacing", kind: "number", min: 0, max: 8, step: 1 },
    ],
  },
  Rectangle: { content: [], style: [{ key: "fill", label: "Fill", kind: "color" }] },
  RoundedRectangle: { content: [], style: [{ key: "fill", label: "Fill", kind: "color" }, { key: "radius", label: "Corner radius", kind: "number", min: 0 }] },
  Circle: { content: [], style: [{ key: "fill", label: "Fill", kind: "color" }] },
  Capsule: { content: [], style: [{ key: "fill", label: "Fill", kind: "color" }] },
};

export function fieldsFor(type: string): { content: FieldSpec[]; style: FieldSpec[] } {
  const spec = NODE_FIELDS[type as NodeType];
  return { content: spec?.content ?? [], style: spec?.style ?? [] };
}

export const COMMON_NUMBER_FIELDS: FieldSpec[] = [
  { key: "cornerRadius", label: "Corner radius", kind: "number", min: 0 },
  { key: "opacity", label: "Opacity", kind: "number", min: 0, max: 1, step: 0.05 },
];

export const COMMON_FLAGS: FieldSpec[] = [
  { key: "hidden", label: "Hidden", kind: "boolean", help: "Bind it, e.g. {{ bookings.count = 0 }}, to show a node only sometimes." },
  { key: "privacy", label: "Privacy sensitive", kind: "boolean", help: "Redacted on the Lock Screen." },
  { key: "accentable", label: "Tints in accented mode", kind: "boolean", help: "Follows the Home Screen tint (widgetAccentable)." },
];

/** Node types that may carry `repeat` (authored only). */
export const REPEATABLE: readonly string[] = ["VStack", "HStack", "ScrollView"];

export const FAMILY_ORDER: Family[] = ["systemSmall", "systemMedium", "systemLarge", "accessoryCircular", "accessoryRectangular", "accessoryInline"];
export const FAMILY_NAMES: Record<Family, string> = {
  systemSmall: "Small", systemMedium: "Medium", systemLarge: "Large",
  accessoryCircular: "Round", accessoryRectangular: "Rectangle", accessoryInline: "One line",
};

/** The sizes as the tabs group them: the Home Screen first, then the Lock Screen. */
export const FAMILY_GROUPS: { name: "Home Screen" | "Lock Screen"; families: Family[] }[] = [
  { name: "Home Screen", families: ["systemSmall", "systemMedium", "systemLarge"] },
  { name: "Lock Screen", families: ["accessoryCircular", "accessoryRectangular", "accessoryInline"] },
];

export const LOCK_SCREEN_HELP = "The Lock Screen shows widgets in one color.";

export function blankDefinition(): Omit<WidgetDefinition, "id"> {
  return {
    schemaVersion: 1,
    name: "Untitled widget",
    families: {
      systemSmall: {
        root: {
          type: "VStack", align: "leading", spacing: 4,
          frame: { maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" },
          children: [{ type: "Text", text: "Hello widget", font: "headline" }, { type: "Text", text: "Edit me", font: "caption", color: "secondary" }],
        },
      },
    },
    dataSources: [],
    refresh: { mode: "push", minIntervalMinutes: 15, fallbackIntervalMinutes: 60 },
  };
}
