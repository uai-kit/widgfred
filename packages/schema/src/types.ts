// Hand-written TypeScript types for the widget schema (schemaVersion 1).
// They mirror the Zod schemas in ./node.ts and the Swift models in ios/WidgetCore.
// Keep all three in sync; the golden fixtures in ../fixtures are the shared test.

export const SCHEMA_VERSION = 1 as const;

export type Family =
  | "systemSmall" | "systemMedium" | "systemLarge"
  /** Lock Screen: round, rectangle, and the one line above the clock. Drawn by the system in one tint. */
  | "accessoryCircular" | "accessoryRectangular" | "accessoryInline";

export type SemanticColor =
  | "primary" | "secondary" | "tertiary" | "accent"
  | "white" | "black" | "clear"
  | "red" | "orange" | "yellow" | "green" | "mint" | "teal" | "cyan"
  | "blue" | "indigo" | "purple" | "pink" | "brown" | "gray";

/** "#RRGGBB" or "#RRGGBBAA" */
export type HexColor = string;
export type ColorLiteral = HexColor | SemanticColor;
export type Color =
  | ColorLiteral
  | { light: ColorLiteral; dark: ColorLiteral }
  | { gradient: "linear"; colors: ColorLiteral[]; angle?: number };

export type Alignment =
  | "center" | "leading" | "trailing" | "top" | "bottom"
  | "topLeading" | "topTrailing" | "bottomLeading" | "bottomTrailing";
export type HAlign = "leading" | "center" | "trailing";
export type VAlign = "top" | "center" | "bottom";

export type TextStyle =
  | "caption2" | "caption" | "footnote" | "subheadline" | "callout" | "body"
  | "headline" | "title3" | "title2" | "title" | "largeTitle";
export type FontWeight =
  | "ultraLight" | "thin" | "light" | "regular" | "medium"
  | "semibold" | "bold" | "heavy" | "black";
export type FontDesign = "default" | "rounded" | "monospaced" | "serif";

export type Padding =
  | number
  | { top?: number; bottom?: number; leading?: number; trailing?: number; horizontal?: number; vertical?: number };

export interface Frame {
  width?: number;
  height?: number;
  minWidth?: number;
  maxWidth?: number | "infinity";
  minHeight?: number;
  maxHeight?: number | "infinity";
  alignment?: Alignment;
}

/**
 * Tapping the node opens a full-screen `screen` of the same definition in the app, with `params` in its scope.
 * Medium/large widgets map it to `Link`; systemSmall only supports a whole-widget tap (`widgetURL`).
 */
export interface OpenAction {
  screen: string;
  params?: Record<string, string | number | boolean>;
}

/**
 * Tapping the node sets or clears today's check-in of `item` in the built-in list `list` (a tracker data source).
 * `item` is usually `{{ item.id }}`. `done` is filled by the server in resolved snapshots (today's state); never authored.
 * A node can't have both `check` and `open`. In widgets it becomes an App Intent button, in screens a request.
 */
export interface CheckAction {
  list: string;
  item: string;
  done?: boolean;
  /** Resolved only: key into the snapshot's `variants` (what it looks like after this tap). */
  variant?: string;
}

export type StoreKind = "count" | "choice" | "date";
/** The resolved operation of a `change`: `clear` is an authored `set: null`. */
export type ChangeOp = "add" | "set" | "clear" | "today";

/**
 * Tapping the node changes the value of `item` in the built-in values `store` (a store data source), with exactly one of:
 * - `add`: a non-zero integer, `count` items only;
 * - `set`: an option id (`choice`) or `null` to clear (`choice`, `date`);
 * - `today: true`: `date` items only, sets it to the user's today.
 * `item` is usually `{{ item.id }}`. A node can't have more than one of `open`, `check` and `change`.
 *
 * Resolved snapshots only: the server also fills what devices need, since they never see the definition.
 * Devices read the operation from `op` (plus `add` or `set` for add/set; `clear` carries `set: null`); never authored.
 */
export interface ChangeAction {
  store: string;
  item: string;
  add?: number;
  /** An option id, or `null` (clear). `null` and absent are different: a clear is an explicit `null`. */
  set?: string | null;
  today?: true;
  /** Resolved only. */
  op?: ChangeOp;
  /** Resolved only: the current value (a number for count, an option id for choice, a `YYYY-MM-DD` day for date) or null. */
  value?: number | string | null;
  /** Resolved only. */
  kind?: StoreKind;
  /** Resolved only. */
  itemName?: string;
  /** Resolved only: the item's goal (count). */
  goal?: number;
  /** Resolved only: the label of the `set` option. */
  optionLabel?: string;
  /** Resolved only: the ready-made accessibility label, e.g. "Add 1 to Glasses, 3 of 8". */
  label?: string;
  /** Resolved only: key into the snapshot's `variants` (what it looks like after this tap). */
  variant?: string;
}

/** The resolved form of {@link ChangeAction}: what the server fills in for devices. */
export interface ResolvedChangeAction extends ChangeAction {
  op: ChangeOp;
  value: number | string | null;
  kind: StoreKind;
  itemName: string;
  label: string;
}

/** Props every node accepts. */
export interface CommonProps {
  open?: OpenAction;
  check?: CheckAction;
  change?: ChangeAction;
  padding?: Padding;
  background?: Color;
  frame?: Frame;
  cornerRadius?: number;
  opacity?: number;
  hidden?: boolean;
  /** Maps to .privacySensitive() */
  privacy?: boolean;
  /** Maps to .widgetAccentable() */
  accentable?: boolean;
}

export interface VStackNode extends CommonProps { type: "VStack"; align?: HAlign; spacing?: number; children: Node[] }
export interface HStackNode extends CommonProps { type: "HStack"; align?: VAlign; spacing?: number; children: Node[] }
/** Vertical scrolling stack. Screens only: widgets can't scroll. */
export interface ScrollViewNode extends CommonProps { type: "ScrollView"; align?: HAlign; spacing?: number; children: Node[] }
export interface ZStackNode extends CommonProps { type: "ZStack"; align?: Alignment; children: Node[] }
export interface SpacerNode extends CommonProps { type: "Spacer"; minLength?: number }
export interface DividerNode extends CommonProps { type: "Divider"; color?: Color }

export type DateStyle = "timer" | "relative" | "time" | "date" | "offset";
export interface TextNode extends CommonProps {
  type: "Text";
  /** Static text. Either `text` or `date` must be set. */
  text?: string;
  /** ISO 8601 date, rendered live by the OS with `dateStyle` (no refresh needed). */
  date?: string;
  dateStyle?: DateStyle;
  font?: TextStyle | number;
  weight?: FontWeight;
  design?: FontDesign;
  color?: Color;
  lineLimit?: number;
  minScale?: number;
  monospacedDigit?: boolean;
  multilineAlign?: HAlign;
  contentTransition?: "numericText" | "opacity";
}
export interface IconNode extends CommonProps { type: "Icon"; name: string; size?: number; weight?: FontWeight; color?: Color }
export interface GaugeNode extends CommonProps {
  type: "Gauge";
  value: number;
  min?: number;
  max?: number;
  label?: string;
  currentValueLabel?: string;
  style?: "circular" | "linear";
  color?: Color;
}
export interface ProgressNode extends CommonProps { type: "Progress"; value: number; label?: string; color?: Color }
export interface ChartPoint { x: string; y: number }
export interface ChartNode extends CommonProps {
  type: "Chart";
  chart: "bar" | "line" | "area";
  data: ChartPoint[];
  color?: Color;
  showAxis?: boolean;
}
export interface ShapeNode extends CommonProps {
  type: "Rectangle" | "RoundedRectangle" | "Circle" | "Capsule";
  fill?: Color;
  /** Only for RoundedRectangle */
  radius?: number;
}

/**
 * A grid of cells (a habit heatmap), filled column by column, oldest value first, at the largest size that fits.
 * A truthy value is a done cell. `emptyColor` defaults to `color` at 15% opacity.
 */
export interface HeatmapNode extends CommonProps {
  type: "Heatmap";
  /** At most 400. */
  values: (number | boolean)[];
  /** 1…14, default 7. */
  rows?: number;
  color?: Color;
  emptyColor?: Color;
  /** Default "square". */
  shape?: "circle" | "square";
  /** Gap between cells, 0…8. */
  spacing?: number;
}

export type Node =
  | VStackNode | HStackNode | ScrollViewNode | ZStackNode | SpacerNode | DividerNode
  | TextNode | IconNode | GaugeNode | ProgressNode | ChartNode | ShapeNode | HeatmapNode;
export type NodeType = Node["type"];

export interface FamilyLayout<N = Node> {
  root: N;
  /** Maps to .containerBackground(for: .widget) */
  background?: Color;
  /** Maps to .contentMarginsDisabled() */
  fullBleed?: boolean;
}

/**
 * Authored-only on VStack/HStack/ScrollView: the server repeats `children` once per item of `items`,
 * with the item in scope as `as` (default "item") and its position as `index`. Resolved trees never contain it.
 */
export interface Repeat { items: string; as?: string; limit?: number }

/** A full-screen layout opened by tapping a node with `open`. */
export interface ScreenLayout<N = Node> {
  title?: string;
  root: N;
  background?: Color;
}

/** An authored node: same shape as Node, but any prop may be a `{{ expression }}` binding string. */
export type AuthoredNode = { type: string; children?: AuthoredNode[]; [prop: string]: unknown };

/** A source an engineer registered in the API (typed, knows the web app's change signals). */
export interface RegisteredSourceRef {
  /** Name used in bindings, e.g. `bookings` → `{{ bookings.count }}` */
  id: string;
  /** Registered source, e.g. `ds_bookings_today` */
  ref: string;
  params?: Record<string, string | number | boolean>;
}

/** A GET request to a JSON web API, made by the API server (never by the phone). */
export interface HttpRequest {
  /**
   * `https://` URL (max 2000 chars). May contain `{{ }}` with `user` and `now` in scope; each interpolated value is
   * URL-encoded. A secret can only be a whole `{{ secrets.NAME }}` binding (never inside a larger expression).
   */
  url: string;
  /** Header name → value (max 20). Values may contain `{{ }}`, e.g. `Bearer {{ secrets.OPENWEATHER_KEY }}`. */
  headers?: Record<string, string>;
  /** JSONata applied to the response body (`$`), without braces; its result becomes the source data. Default: the body. */
  transform?: string;
}

/** A builder-defined web API source. No change signals: widgets using it refresh on their timeline. */
export interface HttpSourceRef {
  /** Name used in bindings, e.g. `weather` → `{{ weather.temperature }}` */
  id: string;
  http: HttpRequest;
  /** A raw response body saved from "Test request", used for sample previews (passes through `transform`). */
  sample?: unknown;
}

/** One habit (or any checkable thing) of a built-in list. */
export interface TrackerItem {
  /** `/^[A-Za-z0-9_-]{1,64}$/`, unique in the list. */
  id: string;
  name: string;
  note?: string;
  icon?: string;
  color?: ColorLiteral;
}

/**
 * A built-in list: items authored in the definition, whose per-user check-ins are stored by the API (no web app involved).
 * It resolves to `{ today, items: [{ id, name, note, icon, color, doneToday, streak, total, days: [{ date, done }] }] }`.
 * Widgets using it refresh at least at the user's midnight.
 */
export interface TrackerSourceRef {
  /** Name used in bindings and in `check.list`, e.g. `habits` → `{{ habits.items }}` */
  id: string;
  tracker: {
    /** At most 50. */
    items: TrackerItem[];
    /** Length of the `days` series, 7…371, default 168. The series starts on the Monday on or before today − days + 1. */
    days?: number;
  };
}

/** One option of a `choice` item. */
export interface StoreOption {
  /** `/^[A-Za-z0-9_-]{1,64}$/`, unique in the item. */
  id: string;
  label: string;
  icon?: string;
  color?: ColorLiteral;
}

interface StoreItemBase {
  /** `/^[A-Za-z0-9_-]{1,64}$/`, unique in the store. */
  id: string;
  name: string;
  note?: string;
  icon?: string;
  color?: ColorLiteral;
}

/** A daily counter: the value resets at the user's midnight. The amount of a change is the action's `add`. */
export interface CountItem extends StoreItemBase {
  kind: "count";
  /** Integer ≥ 1. */
  goal?: number;
  /** Integer ≥ 1, default 9999. */
  max?: number;
}

/** One choice per day, out of 2…10 options. */
export interface ChoiceItem extends StoreItemBase {
  kind: "choice";
  options: StoreOption[];
}

/** One stored day (not daily). `date` is the authored `YYYY-MM-DD` used when nothing is stored. */
export interface DateItem extends StoreItemBase {
  kind: "date";
  date?: string;
}

export type StoreItem = CountItem | ChoiceItem | DateItem;

/**
 * Built-in values: items authored in the definition, whose per-user values are stored by the API (no web app involved).
 * It resolves to `{ today, items: [...], get: { <itemId>: item } }`. Widgets using it refresh at least at the user's midnight.
 */
export interface StoreSourceRef {
  /** Name used in bindings and in `change.store`, e.g. `water` → `{{ water.get.glasses.value }}` */
  id: string;
  store: {
    /** At most 50. */
    items: StoreItem[];
    /** Length of the `days` series, 7…371, default 35. */
    days?: number;
  };
}

export type DataSourceRef = RegisteredSourceRef | HttpSourceRef | TrackerSourceRef | StoreSourceRef;

export function isHttpSource(ds: DataSourceRef): ds is HttpSourceRef {
  return "http" in ds;
}

export function isTrackerSource(ds: DataSourceRef): ds is TrackerSourceRef {
  return "tracker" in ds;
}

export function isStoreSource(ds: DataSourceRef): ds is StoreSourceRef {
  return "store" in ds;
}

export type RefreshMode = "push" | "interval" | "both";
export interface RefreshPolicy {
  mode: RefreshMode;
  minIntervalMinutes: number;
  fallbackIntervalMinutes: number;
}

/** How a definition shows up as a mini app in Widgfred and on the Home Screen. */
export interface AppInfo {
  /** A name from the icon set. */
  icon?: string;
  /** Background of the icon: a hex or a semantic color (never a light/dark pair or a gradient). */
  color?: ColorLiteral;
  /** The id of a screen of this definition: the mini app's main view. Without it the app has no main view. */
  home?: string;
}

export interface WidgetDefinition {
  schemaVersion: typeof SCHEMA_VERSION;
  id: string;
  name: string;
  description?: string;
  app?: AppInfo;
  /** Published version; set by the server. */
  version?: number;
  families: Partial<Record<Family, FamilyLayout<AuthoredNode>>>;
  /** Lock Screen round and rectangle sizes draw the system's soft backdrop behind the content. Default true. */
  lockScreenBackground?: boolean;
  /** Full-screen layouts keyed by screen id (an identifier). Their scope adds `params` from the tap. */
  screens?: Record<string, ScreenLayout<AuthoredNode>>;
  dataSources: DataSourceRef[];
  refresh: RefreshPolicy;
}

/** A fully resolved render tree for one definition, one family and one user. */
export interface Snapshot {
  schemaVersion: typeof SCHEMA_VERSION;
  definitionId: string;
  version: number;
  family: Family;
  generatedAt: string;
  /** sha256 of the canonical JSON of { root, background, fullBleed, lockScreenBackground, … } */
  hash: string;
  root: Node;
  background?: Color;
  fullBleed?: boolean;
  /** Lock Screen families only (always present for them): draw the system's soft backdrop. */
  lockScreenBackground?: boolean;
  /** When the widget should ask again if no push arrives (ISO 8601). */
  nextRefresh: string;
  day?: string;
  timeZone?: string;
  variants?: SnapshotVariants;
}

/**
 * The resolved root after one tap, keyed by the action's variant key, so a phone can show the result before the
 * server confirms it. Variant roots carry no variants of their own.
 */
export type SnapshotVariants = Record<string, { root: Node }>;

/** A resolved full screen for one definition, screen and set of params. */
export interface ScreenSnapshot {
  schemaVersion: typeof SCHEMA_VERSION;
  definitionId: string;
  version: number;
  screen: string;
  params: Record<string, string | number | boolean>;
  title?: string;
  generatedAt: string;
  hash: string;
  root: Node;
  background?: Color;
  /** The user's local day the snapshot was resolved for (`YYYY-MM-DD`, profile time zone). */
  day?: string;
  /** The profile's IANA time zone. */
  timeZone?: string;
  variants?: SnapshotVariants;
}

/** `POST /v1/device/values`. `day` is the phone's local day of the tap (profile zone): today or yesterday. */
export interface DeviceValueRequest {
  definitionId: string;
  store: string;
  item: string;
  add?: number;
  set?: string | null;
  today?: true;
  requestId?: string;
  day?: string;
}

/** `POST /v1/device/checks`. */
export interface DeviceCheckRequest {
  definitionId: string;
  list: string;
  item: string;
  done: boolean;
  requestId?: string;
  day?: string;
}

/** `POST /v1/device/undo`: undo the recorded request with this id. */
export interface DeviceUndoRequest {
  definitionId: string;
  requestId: string;
}

/** 200 of a value request, a retry of it, or an undo of it. */
export interface DeviceValueResponse {
  value: number | string | null;
  day: string;
}

/** 200 of a check request, a retry of it, or an undo of it. */
export interface DeviceCheckResponse {
  done: boolean;
  day: string;
}

/** Error codes of undo: 409 `changed_since` / `too_late`, 404 `not_found`. */
export type UndoErrorCode = "changed_since" | "too_late" | "not_found";

export interface ValidationIssue {
  /** Set instead of `family` for issues in a screen. */
  screen?: string;
  level: "error" | "warning";
  family?: Family;
  /** JSON-pointer-like path, e.g. /families/systemSmall/root/children/1 */
  path: string;
  message: string;
}
