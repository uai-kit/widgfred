import { z } from "zod";
import icons from "./icons.json" with { type: "json" };
import type {
  AuthoredNode,
  Node,
  ScreenSnapshot,
  Snapshot,
  WidgetDefinition,
} from "./types.ts";

export const FAMILIES = ["systemSmall", "systemMedium", "systemLarge"] as const;
export const Family = z.enum(FAMILIES);

export const ICON_NAMES = icons.map((i) => i.name) as [string, ...string[]];

/** `{{ expression }}` somewhere in a string. */
export const BINDING_RE = /\{\{([\s\S]+?)\}\}/;
export const Binding = z
  .string()
  .regex(BINDING_RE, "expected a {{ binding }}")
  .describe("A {{ JSONata expression }} resolved on the server");

const SEMANTIC = [
  "primary", "secondary", "tertiary", "accent", "white", "black", "clear",
  "red", "orange", "yellow", "green", "mint", "teal", "cyan",
  "blue", "indigo", "purple", "pink", "brown", "gray",
] as const;
export const SemanticColor = z.enum(SEMANTIC);
export const HexColor = z.string().regex(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, "expected #RRGGBB or #RRGGBBAA");
export const ColorLiteral = z.union([HexColor, SemanticColor]);
export const Color = z.union([
  ColorLiteral,
  z.object({ light: ColorLiteral, dark: ColorLiteral }).strict(),
  z.object({ gradient: z.literal("linear"), colors: z.array(ColorLiteral).min(2), angle: z.number().optional() }).strict(),
]).meta({ id: "Color" });

export const Alignment = z.enum([
  "center", "leading", "trailing", "top", "bottom",
  "topLeading", "topTrailing", "bottomLeading", "bottomTrailing",
]);
export const HAlign = z.enum(["leading", "center", "trailing"]);
export const VAlign = z.enum(["top", "center", "bottom"]);
export const TextStyle = z.enum([
  "caption2", "caption", "footnote", "subheadline", "callout", "body",
  "headline", "title3", "title2", "title", "largeTitle",
]);
export const FontWeight = z.enum(["ultraLight", "thin", "light", "regular", "medium", "semibold", "bold", "heavy", "black"]);
export const FontDesign = z.enum(["default", "rounded", "monospaced", "serif"]);

const Infinity_ = z.literal("infinity");
const IDENTIFIER = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
/** Screen ids: identifiers of at most 64 characters, the limit deep links accept (links.ts). */
const SCREEN_ID = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;

/** Cells a Heatmap can carry (371 days of a built-in list fit). */
export const HEATMAP_MAX_VALUES = 400;

type Bind = (s: z.ZodType) => z.ZodType;

/**
 * Builds the node schema in one of two modes from a single source:
 * - resolved: what devices receive (values only)
 * - authored: what the builder edits (any prop may also be a {{ binding }})
 */
function makeNodeSchema(id: string, bind: Bind, authored: boolean): z.ZodType {
  const num = bind(z.number());
  const bool = bind(z.boolean());
  const str = bind(z.string());
  const color = bind(Color);

  const padding = bind(
    z.union([
      z.number(),
      z.object({
        top: z.number().optional(), bottom: z.number().optional(),
        leading: z.number().optional(), trailing: z.number().optional(),
        horizontal: z.number().optional(), vertical: z.number().optional(),
      }).strict(),
    ]),
  );
  const frame = z.object({
    width: num.optional(), height: num.optional(),
    minWidth: num.optional(), maxWidth: bind(z.union([z.number(), Infinity_])).optional(),
    minHeight: num.optional(), maxHeight: bind(z.union([z.number(), Infinity_])).optional(),
    alignment: bind(Alignment).optional(),
  }).strict();

  const open = z.object({
    screen: z.string().regex(SCREEN_ID, "must be a screen id (identifier, max 64 characters)"),
    params: z.record(z.string(), bind(z.union([z.string(), z.number(), z.boolean()]))).optional(),
  }).strict();

  // `done` is filled by the server (today's state), so it only exists in resolved nodes.
  const check = z.object({
    list: z.string().min(1),
    item: str,
    ...(authored ? {} : { done: z.boolean().optional() }),
  }).strict();

  // Authored-only: the server expands it, so devices never see it.
  const repeat = authored
    ? { repeat: z.object({ items: Binding, as: z.string().regex(IDENTIFIER).optional(), limit: z.number().int().min(1).optional() }).strict().optional() }
    : {};

  const common = {
    open: open.optional(),
    check: check.optional(),
    padding: padding.optional(),
    background: color.optional(),
    frame: frame.optional(),
    cornerRadius: num.optional(),
    opacity: num.optional(),
    hidden: bool.optional(),
    privacy: bool.optional(),
    accentable: bool.optional(),
  };

  // The id makes the JSON Schema export use a $ref for recursion instead of inlining.
  const node: z.ZodType = z.lazy(() =>
    z.discriminatedUnion("type", [
      z.object({ type: z.literal("VStack"), align: bind(HAlign).optional(), spacing: num.optional(), children: z.array(node), ...repeat, ...common }).strict(),
      z.object({ type: z.literal("HStack"), align: bind(VAlign).optional(), spacing: num.optional(), children: z.array(node), ...repeat, ...common }).strict(),
      z.object({ type: z.literal("ScrollView"), align: bind(HAlign).optional(), spacing: num.optional(), children: z.array(node), ...repeat, ...common }).strict(),
      z.object({ type: z.literal("ZStack"), align: bind(Alignment).optional(), children: z.array(node), ...common }).strict(),
      z.object({ type: z.literal("Spacer"), minLength: num.optional(), ...common }).strict(),
      z.object({ type: z.literal("Divider"), color: color.optional(), ...common }).strict(),
      z.object({
        type: z.literal("Text"),
        text: str.optional(),
        date: str.optional(),
        dateStyle: bind(z.enum(["timer", "relative", "time", "date", "offset"])).optional(),
        font: bind(z.union([TextStyle, z.number()])).optional(),
        weight: bind(FontWeight).optional(),
        design: bind(FontDesign).optional(),
        color: color.optional(),
        lineLimit: num.optional(),
        minScale: num.optional(),
        monospacedDigit: bool.optional(),
        multilineAlign: bind(HAlign).optional(),
        contentTransition: bind(z.enum(["numericText", "opacity"])).optional(),
        ...common,
      }).strict(),
      z.object({ type: z.literal("Icon"), name: bind(z.enum(ICON_NAMES)), size: num.optional(), weight: bind(FontWeight).optional(), color: color.optional(), ...common }).strict(),
      z.object({
        type: z.literal("Gauge"), value: num, min: num.optional(), max: num.optional(),
        label: str.optional(), currentValueLabel: str.optional(),
        style: bind(z.enum(["circular", "linear"])).optional(), color: color.optional(), ...common,
      }).strict(),
      z.object({ type: z.literal("Progress"), value: num, label: str.optional(), color: color.optional(), ...common }).strict(),
      z.object({
        type: z.literal("Chart"),
        chart: bind(z.enum(["bar", "line", "area"])),
        data: bind(z.array(z.object({ x: z.string(), y: z.number() }).strict())),
        color: color.optional(),
        showAxis: bool.optional(),
        ...common,
      }).strict(),
      z.object({
        type: z.literal("Heatmap"),
        values: bind(z.array(z.union([z.number(), z.boolean()])).max(HEATMAP_MAX_VALUES)),
        rows: bind(z.number().int().min(1).max(14)).optional(),
        color: color.optional(),
        emptyColor: color.optional(),
        shape: bind(z.enum(["circle", "square"])).optional(),
        spacing: bind(z.number().min(0).max(8)).optional(),
        ...common,
      }).strict(),
      ...(["Rectangle", "RoundedRectangle", "Circle", "Capsule"] as const).map((t) =>
        z.object({ type: z.literal(t), fill: color.optional(), radius: num.optional(), ...common }).strict(),
      ),
    ]),
  ).meta({ id });
  return node;
}

export const ResolvedNode = makeNodeSchema("Node", (s) => s, false) as z.ZodType<Node>;
export const AuthoredNodeSchema = makeNodeSchema("AuthoredNode", (s) => z.union([s, Binding]), true) as z.ZodType<AuthoredNode>;

const familyLayout = (node: z.ZodType, color: z.ZodType) =>
  z.object({ root: node, background: color.optional(), fullBleed: z.boolean().optional() }).strict();

const screenLayout = (node: z.ZodType, color: z.ZodType, str: z.ZodType) =>
  z.object({ title: str.optional(), root: node, background: color.optional() }).strict();

const SOURCE_ID = z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/, "must be a valid identifier");

export const RegisteredSourceRef = z.object({
  id: SOURCE_ID,
  ref: z.string().min(1),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
}).strict();

/** Limits on builder-defined requests; the API enforces network guards on top (see docs/api.md). */
export const HTTP_LIMITS = { urlLength: 2000, headers: 20, headerValueLength: 1000, transformLength: 4000 } as const;

/** Data sources per definition: each resolve fetches all of them at once. */
export const MAX_DATA_SOURCES = 10;

export const HttpRequest = z.object({
  url: z.string().max(HTTP_LIMITS.urlLength).regex(/^https?:\/\/[^\s/?#]+([/?#].*)?$/s, "must be an http(s) URL"),
  headers: z.record(
    z.string().regex(/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/, "must be a valid header name"),
    z.string().max(HTTP_LIMITS.headerValueLength),
  ).refine((h) => Object.keys(h).length <= HTTP_LIMITS.headers, `at most ${HTTP_LIMITS.headers} headers`).optional(),
  transform: z.string().max(HTTP_LIMITS.transformLength).optional(),
}).strict();

export const HttpSourceRef = z.object({ id: SOURCE_ID, http: HttpRequest, sample: z.unknown().optional() }).strict();

/** Limits of a built-in list. */
export const TRACKER_LIMITS = { items: 50, nameLength: 80, noteLength: 200, minDays: 7, maxDays: 371, defaultDays: 168 } as const;
export const TRACKER_ITEM_ID = /^[A-Za-z0-9_-]{1,64}$/;

export const TrackerItem = z.object({
  id: z.string().regex(TRACKER_ITEM_ID, "must be 1-64 letters, digits, `_` or `-`"),
  name: z.string().min(1).max(TRACKER_LIMITS.nameLength),
  note: z.string().max(TRACKER_LIMITS.noteLength).optional(),
  icon: z.enum(ICON_NAMES).optional(),
  color: ColorLiteral.optional(),
}).strict();

export const TrackerSourceRef = z.object({
  id: SOURCE_ID,
  tracker: z.object({
    items: z.array(TrackerItem).max(TRACKER_LIMITS.items, `at most ${TRACKER_LIMITS.items} items`).superRefine((items, ctx) => {
      const seen = new Set<string>();
      items.forEach((it, i) => {
        if (seen.has(it.id)) ctx.addIssue({ code: "custom", path: [i, "id"], message: `duplicate item id "${it.id}"` });
        seen.add(it.id);
      });
    }),
    days: z.number().int().min(TRACKER_LIMITS.minDays).max(TRACKER_LIMITS.maxDays).optional(),
  }).strict(),
}).strict();

export const DataSourceRef = z.union([RegisteredSourceRef, HttpSourceRef, TrackerSourceRef]);

export const RefreshPolicy = z.object({
  mode: z.enum(["push", "interval", "both"]),
  minIntervalMinutes: z.number().int().min(1),
  fallbackIntervalMinutes: z.number().int().min(5),
}).strict();

const AppInfoSchema = z.object({
  icon: z.enum(ICON_NAMES, { error: "unknown icon: pick a name from the icon set" }).optional(),
  color: z.union([HexColor, SemanticColor], { error: "expected #RRGGBB, #RRGGBBAA or a color name like accent (no light/dark pairs or gradients)" }).optional(),
  home: z.string().optional(),
}).strict();

export const WidgetDefinitionSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  name: z.string().min(1).max(80),
  description: z.string().max(300).optional(),
  app: AppInfoSchema.optional(),
  version: z.number().int().min(1).optional(),
  families: z.object({
    systemSmall: familyLayout(AuthoredNodeSchema, z.union([Color, Binding])).optional(),
    systemMedium: familyLayout(AuthoredNodeSchema, z.union([Color, Binding])).optional(),
    systemLarge: familyLayout(AuthoredNodeSchema, z.union([Color, Binding])).optional(),
  }).strict().refine((f) => Object.keys(f).length > 0, "at least one family is required"),
  screens: z.record(
    z.string().regex(SCREEN_ID, "screen ids must be identifiers of at most 64 characters"),
    screenLayout(AuthoredNodeSchema, z.union([Color, Binding]), z.string()),
  ).optional(),
  dataSources: z.array(DataSourceRef).max(MAX_DATA_SOURCES, `at most ${MAX_DATA_SOURCES} data sources`),
  refresh: RefreshPolicy,
}).strict().superRefine((def, ctx) => {
  const home = def.app?.home;
  if (home !== undefined && !Object.hasOwn(def.screens ?? {}, home)) {
    ctx.addIssue({ code: "custom", path: ["app", "home"], message: `main screen "${home}" isn't a screen this widget defines` });
  }
}) as unknown as z.ZodType<WidgetDefinition>;

export const SnapshotSchema = z.object({
  schemaVersion: z.literal(1),
  definitionId: z.string(),
  version: z.number().int(),
  family: Family,
  generatedAt: z.string(),
  hash: z.string(),
  root: ResolvedNode,
  background: Color.optional(),
  fullBleed: z.boolean().optional(),
  nextRefresh: z.string(),
}).strict() as unknown as z.ZodType<Snapshot>;

/** Resolved layout for one family (used to validate a resolved tree before it becomes a snapshot). */
export const ResolvedFamilyLayout = familyLayout(ResolvedNode, Color);
/** Resolved layout for one screen. */
export const ResolvedScreenLayout = screenLayout(ResolvedNode, Color, z.string());

export const ScreenSnapshotSchema = z.object({
  schemaVersion: z.literal(1),
  definitionId: z.string(),
  version: z.number().int(),
  screen: z.string(),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  title: z.string().optional(),
  generatedAt: z.string(),
  hash: z.string(),
  root: ResolvedNode,
  background: Color.optional(),
}).strict() as unknown as z.ZodType<ScreenSnapshot>;
