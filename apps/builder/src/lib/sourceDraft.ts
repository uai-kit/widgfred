// Pure logic behind the add/edit data source modal: a LOCAL draft of one source (with stable row ids for headers and
// parameters), its validation, name suggestion, "stale test result" detection and applying it to a definition.
import {
  HTTP_LIMITS, MAX_DATA_SOURCES, STORE_LIMITS, TRACKER_ITEM_ID, TRACKER_LIMITS, isHttpSource, isStoreSource, isTrackerSource, schemas,
  type ColorLiteral, type DataSourceRef, type HttpRequest, type StoreItem, type StoreKind, type StoreSourceRef, type TrackerItem, type TrackerSourceRef,
  type ValidationIssue, type WidgetDefinition,
} from "@widgfred/schema";
import { HEADER_NAME, SAMPLE_MAX_BYTES, jsonBytes, uniqueName, bindingOf } from "./httpSource.ts";

/** Names the widget scope already uses (`{{ user.name }}`, `{{ now }}`). */
export const RESERVED_NAMES: readonly string[] = ["user", "now"];

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

// ------------------------------------------------------------------------------------------- rows

/** A header or parameter row. `rid` never changes while the row exists, so typing in `name` keeps focus. */
export interface KvRow { rid: string; name: string; value: string }

let rowCounter = 0;
export const newRowId = (): string => `row${++rowCounter}`;

export function rowsFromRecord(record: Record<string, string | number | boolean> | undefined): KvRow[] {
  return Object.entries(record ?? {}).map(([name, value]) => ({ rid: newRowId(), name, value: String(value) }));
}

const isBlank = (r: KvRow) => r.name.trim() === "" && r.value.trim() === "";

/** Rows that carry something (blank rows are dropped, rows with only a value are an error caught by `checkDraft`). */
const meaningful = (rows: KvRow[]) => rows.filter((r) => !isBlank(r) && r.name.trim() !== "");

export function addRow(rows: KvRow[], max = Infinity): KvRow[] {
  return rows.length >= max ? rows : [...rows, { rid: newRowId(), name: "", value: "" }];
}
export const removeRow = (rows: KvRow[], rid: string): KvRow[] => rows.filter((r) => r.rid !== rid);
/** Renames a row in place; the row keeps its id (and so its position and focus). */
export const renameRow = (rows: KvRow[], rid: string, name: string): KvRow[] => rows.map((r) => (r.rid === rid ? { ...r, name } : r));
export const setRowValue = (rows: KvRow[], rid: string, value: string): KvRow[] => rows.map((r) => (r.rid === rid ? { ...r, value } : r));

/** Adds `Authorization: Bearer {{ secrets.NAME }}` (named `Authorization-2`… if taken). Refused at the header limit. */
export function addSecretRow(rows: KvRow[], secret: string): KvRow[] {
  if (rows.length >= HTTP_LIMITS.headers) return rows;
  const used = new Set(rows.map((r) => r.name.trim().toLowerCase()));
  let name = "Authorization";
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `Authorization-${n}`;
  return [...rows, { rid: newRowId(), name, value: `Bearer ${bindingOf(`secrets.${secret}`)}` }];
}

/** "5" → 5, "true" → true, anything else (including bindings) stays text. */
export function coerceParam(raw: string): string | number | boolean {
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (raw.trim() !== "" && /^-?\d+(\.\d+)?$/.test(raw.trim())) return Number(raw);
  return raw;
}

// ------------------------------------------------------------------------------------------ drafts

interface DraftBase { name: string; /** false while the name still follows the URL. */ nameTouched: boolean }
export interface HttpDraft extends DraftBase {
  kind: "http";
  url: string;
  headers: KvRow[];
  transform: string;
  /** Saved response body; undefined when there is none. */
  sample: unknown;
}
export interface RegisteredDraft extends DraftBase {
  kind: "registered";
  ref: string;
  params: KvRow[];
}
/** One item of a built-in list. `rid` is the stable row id (like `KvRow`); `id` is the item id saved in the definition. */
export interface TrackerRow {
  rid: string;
  /** "" until the item has a name. A new item's id follows its name until the list is saved. */
  id: string;
  /** Saved items keep their id when renamed: a "Check today" button may point at it. */
  locked: boolean;
  name: string;
  note: string;
  /** "" = none. */
  icon: string;
  /** "" = none. */
  color: string;
}
export interface TrackerDraft extends DraftBase {
  kind: "tracker";
  /** What is typed in "Days shown"; "" = the default. */
  days: string;
  items: TrackerRow[];
}
/** One option of a choice item. `rid` is the stable row id; `id` is the option id saved in the definition. */
export interface StoreOptionRow {
  rid: string;
  /** "" until the option has a name; saved options keep their id when renamed. */
  id: string;
  locked: boolean;
  label: string;
  /** "" = none. */
  icon: string;
  /** "" = none. */
  color: string;
}
/** One item of built-in values. What is typed for the other kinds is kept while the kind changes, but only the kind's own is saved. */
export interface StoreRow {
  rid: string;
  id: string;
  locked: boolean;
  name: string;
  note: string;
  icon: string;
  color: string;
  kind: StoreKind;
  /** Count: what is typed in "Goal"; "" = none. */
  goal: string;
  /** Count: what is typed in "Highest value"; "" = the default. */
  max: string;
  /** Date: `YYYY-MM-DD`; "" = none. */
  date: string;
  options: StoreOptionRow[];
}
export interface StoreDraft extends DraftBase {
  kind: "store";
  /** What is typed in "Days shown"; "" = the default. */
  days: string;
  items: StoreRow[];
}
export type SourceDraft = HttpDraft | RegisteredDraft | TrackerDraft | StoreDraft;

// ---------------------------------------------------------------------------------- built-in list

/** `Morning Run` → `morning-run`: lower-case letters, digits and `-`, at most 58 characters, never one of `taken`. */
export function slugId(name: string, taken: ReadonlySet<string>): string {
  const base = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 56).replace(/-+$/, "") || "item";
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

const blankRow = (): TrackerRow => ({ rid: newRowId(), id: "", locked: false, name: "", note: "", icon: "", color: "" });
const isBlankItem = (r: TrackerRow) => r.name.trim() === "" && r.note.trim() === "" && r.icon === "" && r.color === "";

export function newTrackerDraft(taken: ReadonlySet<string>): TrackerDraft {
  return { kind: "tracker", name: uniqueName("habits", new Set([...taken, ...RESERVED_NAMES])), nameTouched: false, days: "", items: [blankRow()] };
}

export function addTrackerItem(rows: TrackerRow[], max = TRACKER_LIMITS.items): TrackerRow[] {
  return rows.length >= max ? rows : [...rows, blankRow()];
}
export const removeTrackerItem = (rows: TrackerRow[], rid: string): TrackerRow[] => rows.filter((r) => r.rid !== rid);

/** Moves a row one place up (-1) or down (1). Past either end the same array comes back. */
export function moveTrackerItem<T extends { rid: string }>(rows: T[], rid: string, delta: -1 | 1): T[] {
  const from = rows.findIndex((r) => r.rid === rid);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= rows.length) return rows;
  const next = rows.slice();
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}

/** Edits a row. A new item's id is made from its name (unique among the others); a saved item keeps its id. */
export function setTrackerItem(rows: TrackerRow[], rid: string, patch: Partial<Pick<TrackerRow, "name" | "note" | "icon" | "color">>): TrackerRow[] {
  return rows.map((r) => {
    if (r.rid !== rid) return r;
    const next = { ...r, ...patch };
    if (patch.name !== undefined && !r.locked) {
      const others = new Set(rows.filter((o) => o.rid !== rid && o.id !== "").map((o) => o.id));
      next.id = patch.name.trim() === "" ? "" : slugId(patch.name, others);
    }
    return next;
  });
}

/** The items to save: blank rows are dropped, and every id is valid and unique. */
function trackerItems(rows: TrackerRow[]): TrackerItem[] {
  const used = new Set<string>();
  return rows.filter((r) => !isBlankItem(r)).map((r) => {
    const name = r.name.trim();
    const id = r.id !== "" && TRACKER_ITEM_ID.test(r.id) && !used.has(r.id) ? r.id : slugId(name, used);
    used.add(id);
    const note = r.note.trim();
    return {
      id, name,
      ...(note !== "" ? { note } : {}),
      ...(r.icon !== "" ? { icon: r.icon } : {}),
      ...(r.color !== "" ? { color: r.color as ColorLiteral } : {}),
    };
  });
}

function trackerToSource(d: TrackerDraft): TrackerSourceRef {
  const days = d.days.trim();
  return { id: d.name.trim(), tracker: { items: trackerItems(d.items), ...(days !== "" ? { days: Number(days) } : {}) } };
}

const checkDays = (raw: string): string | null => {
  const t = raw.trim();
  const ok = t === "" || (/^\d+$/.test(t) && Number(t) >= TRACKER_LIMITS.minDays && Number(t) <= TRACKER_LIMITS.maxDays);
  return ok ? null : `“Days shown” must be a whole number from ${TRACKER_LIMITS.minDays} to ${TRACKER_LIMITS.maxDays}.`;
};

function checkTracker(d: TrackerDraft, taken: ReadonlySet<string>): DraftCheck {
  const rows: Record<string, string> = {};
  const position: Record<string, number> = {};
  d.items.forEach((r, i) => {
    position[r.rid] = i + 1;
    if (isBlankItem(r)) return;
    if (r.name.trim() === "") rows[r.rid] = "Give this item a name.";
    else if (r.name.trim().length > TRACKER_LIMITS.nameLength) rows[r.rid] = `Item names can have at most ${TRACKER_LIMITS.nameLength} characters.`;
    else if (r.note.trim().length > TRACKER_LIMITS.noteLength) rows[r.rid] = `Notes can have at most ${TRACKER_LIMITS.noteLength} characters.`;
  });
  const [rowId, rowProblem] = Object.entries(rows)[0] ?? [];
  const count = d.items.filter((r) => !isBlankItem(r)).length;
  const check: DraftCheck = {
    name: checkName(d.name, taken), url: null, transform: null, days: checkDays(d.days), rows,
    rowBlocker: rowId && rowProblem ? `Fix item ${position[rowId]}: ${rowProblem}` : null,
    blocker: null,
  };
  const tooMany = count > TRACKER_LIMITS.items ? `A list can have up to ${TRACKER_LIMITS.items} items. Remove some to continue.` : null;
  check.blocker = check.name ?? check.days ?? check.rowBlocker ?? tooMany;
  if (!check.blocker) {
    const r = schemas.DataSourceRef.safeParse(draftToSource(d));
    if (!r.success) check.blocker = `This list isn’t valid yet: ${r.error.issues[0]?.message ?? "check the fields"}.`;
  }
  return check;
}

// -------------------------------------------------------------------------------- built-in values

const blankOption = (): StoreOptionRow => ({ rid: newRowId(), id: "", locked: false, label: "", icon: "", color: "" });
const isBlankOption = (o: StoreOptionRow) => o.label.trim() === "" && o.icon === "" && o.color === "";
const blankStoreRow = (): StoreRow => ({
  rid: newRowId(), id: "", locked: false, name: "", note: "", icon: "", color: "", kind: "count", goal: "", max: "", date: "", options: [],
});
/** The kind of a row does not make it "filled in": a row nobody typed in is dropped when saving. */
const isBlankStoreRow = (r: StoreRow) =>
  r.name.trim() === "" && r.note.trim() === "" && r.icon === "" && r.color === "" && r.goal.trim() === "" && r.max.trim() === ""
  && r.date.trim() === "" && r.options.every(isBlankOption);

export function newStoreDraft(taken: ReadonlySet<string>): StoreDraft {
  return { kind: "store", name: uniqueName("values", new Set([...taken, ...RESERVED_NAMES])), nameTouched: false, days: "", items: [blankStoreRow()] };
}

export function addStoreItem(rows: StoreRow[], max = STORE_LIMITS.items): StoreRow[] {
  return rows.length >= max ? rows : [...rows, blankStoreRow()];
}
export const removeStoreItem = (rows: StoreRow[], rid: string): StoreRow[] => rows.filter((r) => r.rid !== rid);

/** Moves a row one place up (-1) or down (1). Past either end the same array comes back. */
export const moveStoreItem = (rows: StoreRow[], rid: string, delta: -1 | 1): StoreRow[] => moveTrackerItem(rows, rid, delta);

/** Edits a row. A new item's id is made from its name (unique among the others); a saved item keeps its id. */
export function setStoreItem(
  rows: StoreRow[], rid: string,
  patch: Partial<Pick<StoreRow, "name" | "note" | "icon" | "color" | "kind" | "goal" | "max" | "date">>,
): StoreRow[] {
  return rows.map((r) => {
    if (r.rid !== rid) return r;
    const next = { ...r, ...patch };
    if (patch.name !== undefined && !r.locked) {
      const others = new Set(rows.filter((o) => o.rid !== rid && o.id !== "").map((o) => o.id));
      next.id = patch.name.trim() === "" ? "" : slugId(patch.name, others);
    }
    // A choice needs at least two options: offer two empty ones to type in.
    if (patch.kind === "choice" && next.options.length === 0) next.options = [blankOption(), blankOption()];
    return next;
  });
}

const mapRow = (rows: StoreRow[], rid: string, f: (r: StoreRow) => StoreRow): StoreRow[] => rows.map((r) => (r.rid === rid ? f(r) : r));

export const addStoreOption = (rows: StoreRow[], rid: string): StoreRow[] =>
  mapRow(rows, rid, (r) => (r.options.length >= STORE_LIMITS.maxOptions ? r : { ...r, options: [...r.options, blankOption()] }));

export const removeStoreOption = (rows: StoreRow[], rid: string, oid: string): StoreRow[] =>
  mapRow(rows, rid, (r) => ({ ...r, options: r.options.filter((o) => o.rid !== oid) }));

/** Edits an option. A new option's id is made from its label (unique among the others); a saved option keeps its id. */
export function setStoreOption(
  rows: StoreRow[], rid: string, oid: string, patch: Partial<Pick<StoreOptionRow, "label" | "icon" | "color">>,
): StoreRow[] {
  return mapRow(rows, rid, (r) => ({
    ...r,
    options: r.options.map((o) => {
      if (o.rid !== oid) return o;
      const next = { ...o, ...patch };
      if (patch.label !== undefined && !o.locked) {
        const others = new Set(r.options.filter((p) => p.rid !== oid && p.id !== "").map((p) => p.id));
        next.id = patch.label.trim() === "" ? "" : slugId(patch.label, others);
      }
      return next;
    }),
  }));
}

function storeOptions(options: StoreOptionRow[]) {
  const used = new Set<string>();
  return options.filter((o) => !isBlankOption(o)).map((o) => {
    const label = o.label.trim();
    const id = o.id !== "" && TRACKER_ITEM_ID.test(o.id) && !used.has(o.id) ? o.id : slugId(label, used);
    used.add(id);
    return {
      id, label,
      ...(o.icon !== "" ? { icon: o.icon } : {}),
      ...(o.color !== "" ? { color: o.color as ColorLiteral } : {}),
    };
  });
}

/** The items to save: blank rows are dropped, every id is valid and unique, and each item keeps only what its kind uses. */
function storeItems(rows: StoreRow[]): StoreItem[] {
  const used = new Set<string>();
  return rows.filter((r) => !isBlankStoreRow(r)).map((r): StoreItem => {
    const name = r.name.trim();
    const id = r.id !== "" && TRACKER_ITEM_ID.test(r.id) && !used.has(r.id) ? r.id : slugId(name, used);
    used.add(id);
    const note = r.note.trim();
    const base = {
      id, name,
      ...(note !== "" ? { note } : {}),
      ...(r.icon !== "" ? { icon: r.icon } : {}),
      ...(r.color !== "" ? { color: r.color as ColorLiteral } : {}),
    };
    if (r.kind === "choice") return { ...base, kind: "choice", options: storeOptions(r.options) };
    if (r.kind === "date") return { ...base, kind: "date", ...(r.date.trim() !== "" ? { date: r.date.trim() } : {}) };
    const goal = r.goal.trim();
    const max = r.max.trim();
    return { ...base, kind: "count", ...(goal !== "" ? { goal: Number(goal) } : {}), ...(max !== "" ? { max: Number(max) } : {}) };
  });
}

function storeToSource(d: StoreDraft): StoreSourceRef {
  const days = d.days.trim();
  return { id: d.name.trim(), store: { items: storeItems(d.items), ...(days !== "" ? { days: Number(days) } : {}) } };
}

const isWhole = (raw: string) => raw.trim() === "" || (/^\d+$/.test(raw.trim()) && Number(raw.trim()) >= 1);
const isRealDay = (raw: string) => {
  const t = raw.trim();
  return t === "" || schemas.DAY.safeParse(t).success;
};

/** The first problem of one item, in plain words. */
function storeRowProblem(r: StoreRow): string | null {
  if (isBlankStoreRow(r)) return null;
  if (r.name.trim() === "") return "Give this item a name.";
  if (r.name.trim().length > STORE_LIMITS.nameLength) return `Item names can have at most ${STORE_LIMITS.nameLength} characters.`;
  if (r.note.trim().length > STORE_LIMITS.noteLength) return `Notes can have at most ${STORE_LIMITS.noteLength} characters.`;
  if (r.kind === "count") {
    if (!isWhole(r.goal)) return "“Goal” must be a whole number, 1 or more.";
    if (!isWhole(r.max)) return "“Highest value” must be a whole number, 1 or more.";
  }
  if (r.kind === "date" && !isRealDay(r.date)) return "“Date” must be a real day, like 2026-12-19.";
  if (r.kind === "choice") {
    const filled = r.options.filter((o) => !isBlankOption(o));
    if (filled.some((o) => o.label.trim() === "")) return "Give every option a name.";
    if (filled.length < STORE_LIMITS.minOptions) return `A choice needs at least ${STORE_LIMITS.minOptions} options.`;
    if (filled.length > STORE_LIMITS.maxOptions) return `A choice can have up to ${STORE_LIMITS.maxOptions} options.`;
    if (filled.some((o) => o.label.trim().length > STORE_LIMITS.optionLabelLength)) return `Option names can have at most ${STORE_LIMITS.optionLabelLength} characters.`;
  }
  return null;
}

function checkStore(d: StoreDraft, taken: ReadonlySet<string>): DraftCheck {
  const rows: Record<string, string> = {};
  const position: Record<string, number> = {};
  d.items.forEach((r, i) => {
    position[r.rid] = i + 1;
    const problem = storeRowProblem(r);
    if (problem) rows[r.rid] = problem;
  });
  const [rowId, rowProblem] = Object.entries(rows)[0] ?? [];
  const count = d.items.filter((r) => !isBlankStoreRow(r)).length;
  const check: DraftCheck = {
    name: checkName(d.name, taken), url: null, transform: null, days: checkDays(d.days), rows,
    rowBlocker: rowId && rowProblem ? `Fix item ${position[rowId]}: ${rowProblem}` : null,
    blocker: null,
  };
  const tooMany = count > STORE_LIMITS.items ? `Built-in values can have up to ${STORE_LIMITS.items} items. Remove some to continue.` : null;
  check.blocker = check.name ?? check.days ?? check.rowBlocker ?? tooMany;
  if (!check.blocker) {
    const r = schemas.DataSourceRef.safeParse(draftToSource(d));
    if (!r.success) check.blocker = `These values aren’t valid yet: ${r.error.issues[0]?.message ?? "check the fields"}.`;
  }
  return check;
}

export function newHttpDraft(taken: ReadonlySet<string>): HttpDraft {
  return { kind: "http", name: suggestName("", taken), nameTouched: false, url: "", headers: [], transform: "", sample: undefined };
}

/** A registered source starts with a name from its ref (`ds_bookings_today` → `bookings`). */
export function newRegisteredDraft(ref: string, taken: ReadonlySet<string>): RegisteredDraft {
  const word = ref.replace(/^ds_/, "").split("_")[0]!.replace(/[^a-zA-Z0-9_]/g, "") || "data";
  const base = /^[a-zA-Z_]/.test(word) ? word : `d${word}`;
  return { kind: "registered", name: uniqueName(base, new Set([...taken, ...RESERVED_NAMES])), nameTouched: false, ref, params: [] };
}

export function draftFromSource(ds: DataSourceRef): SourceDraft {
  if (isStoreSource(ds)) {
    return {
      kind: "store", name: ds.id, nameTouched: true, days: ds.store.days === undefined ? "" : String(ds.store.days),
      items: ds.store.items.map((i): StoreRow => ({
        rid: newRowId(), id: i.id, locked: true, name: i.name, note: i.note ?? "", icon: i.icon ?? "", color: i.color ?? "", kind: i.kind,
        goal: i.kind === "count" && i.goal !== undefined ? String(i.goal) : "",
        max: i.kind === "count" && i.max !== undefined ? String(i.max) : "",
        date: i.kind === "date" ? i.date ?? "" : "",
        options: i.kind === "choice"
          ? i.options.map((o) => ({ rid: newRowId(), id: o.id, locked: true, label: o.label, icon: o.icon ?? "", color: o.color ?? "" }))
          : [],
      })),
    };
  }
  if (isTrackerSource(ds)) {
    return {
      kind: "tracker", name: ds.id, nameTouched: true, days: ds.tracker.days === undefined ? "" : String(ds.tracker.days),
      items: ds.tracker.items.map((i) => ({
        rid: newRowId(), id: i.id, locked: true, name: i.name, note: i.note ?? "", icon: i.icon ?? "", color: i.color ?? "",
      })),
    };
  }
  if (isHttpSource(ds)) {
    return {
      kind: "http", name: ds.id, nameTouched: true, url: ds.http.url, headers: rowsFromRecord(ds.http.headers),
      transform: ds.http.transform ?? "", sample: ds.sample,
    };
  }
  return { kind: "registered", name: ds.id, nameTouched: true, ref: ds.ref, params: rowsFromRecord(ds.params) };
}

export function draftToHttp(d: HttpDraft): HttpRequest {
  const headers = Object.fromEntries(meaningful(d.headers).map((r) => [r.name.trim(), r.value]));
  return {
    url: d.url.trim(),
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
    ...(d.transform.trim() !== "" ? { transform: d.transform } : {}),
  };
}

export function draftToSource(d: SourceDraft): DataSourceRef {
  const id = d.name.trim();
  if (d.kind === "tracker") return trackerToSource(d);
  if (d.kind === "store") return storeToSource(d);
  if (d.kind === "http") return { id, http: draftToHttp(d), ...(d.sample !== undefined ? { sample: d.sample } : {}) };
  const params = Object.fromEntries(meaningful(d.params).map((r) => [r.name.trim(), coerceParam(r.value)]));
  return { id, ref: d.ref, ...(Object.keys(params).length > 0 ? { params } : {}) };
}

/** True when the draft differs from where it started (row ids and the name-follows-URL flag do not count). */
export function isDraftDirty(initial: SourceDraft, current: SourceDraft): boolean {
  return JSON.stringify(draftToSource(initial)) !== JSON.stringify(draftToSource(current));
}

/**
 * Going Back from the configure step throws the draft away. True when that would lose something: the draft differs from
 * the one the step started with (the same comparison as `isDraftDirty`).
 */
export function backNeedsConfirm(initial: SourceDraft | null, current: SourceDraft | null): boolean {
  return !!initial && !!current && isDraftDirty(initial, current);
}

/** The line shown under a source in the list: its first problem (errors first) and how many others there are. */
export function problemSummary(problems: readonly ValidationIssue[]): { level: ValidationIssue["level"]; message: string; more: number } | null {
  const first = problems.find((p) => p.level === "error") ?? problems[0];
  return first ? { level: first.level, message: first.message, more: problems.length - 1 } : null;
}

// -------------------------------------------------------------------------------- names from a URL

/** The host of an http(s) URL, even when the rest holds `{{ }}` templates. `null` when there is none. */
export function hostOf(url: string): string | null {
  const m = /^https?:\/\/([^/?#\s]+)/.exec(url.trim());
  if (!m) return null;
  const host = m[1]!.split("@").pop()!.replace(/:\d*$/, "");
  return host === "" ? null : host;
}

const GENERIC_LEADING = new Set(["www", "api", "apis", "data", "rest", "public"]);
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "edu", "ac"]);

function camel(label: string): string {
  const parts = label.split(/[^a-z0-9]+/i).filter(Boolean);
  return parts.map((p, i) => (i === 0 ? p.toLowerCase() : p[0]!.toUpperCase() + p.slice(1).toLowerCase())).join("");
}

/** A binding name for a URL: `api.open-meteo.com` → `openMeteo`. Unique among `taken` and never a reserved name. */
export function suggestName(url: string, taken: ReadonlySet<string>): string {
  const host = hostOf(url);
  let base = "api";
  if (host && !/^[\d.]+$/.test(host) && !host.startsWith("[")) {
    const labels = host.toLowerCase().split(".").filter(Boolean);
    if (labels.length > 1) labels.pop(); // the TLD
    if (labels.length > 1 && SECOND_LEVEL.has(labels[labels.length - 1]!)) labels.pop(); // co.uk
    while (labels.length > 1 && GENERIC_LEADING.has(labels[0]!)) labels.shift();
    const word = camel(labels[labels.length - 1] ?? "");
    if (word) base = /^[a-z_]/i.test(word) ? word : `api${word}`;
  }
  return uniqueName(base, new Set([...taken, ...RESERVED_NAMES]));
}

/** Sets the URL; while the user has not chosen a name, the name follows the URL. */
export function withUrl(d: HttpDraft, url: string, taken: ReadonlySet<string>): HttpDraft {
  return { ...d, url, ...(d.nameTouched ? {} : { name: suggestName(url, taken) }) };
}

/** What the secondary line of a source row shows: the host for a web API. */
export function sourceHost(ds: DataSourceRef): string | null {
  return isHttpSource(ds) ? hostOf(ds.http.url) : null;
}

// ------------------------------------------------------------------------------------- validation

export function checkName(name: string, taken: ReadonlySet<string>): string | null {
  const n = name.trim();
  if (n === "") return "Give this data source a name.";
  if (!IDENT.test(n)) return "Use letters, digits and _ only, and don’t start with a digit.";
  if (RESERVED_NAMES.includes(n)) return `“${n}” is already used by the widget itself. Pick another name.`;
  if (taken.has(n)) return `You already have a data source called “${n}”.`;
  return null;
}

export function checkUrl(raw: string): string | null {
  const url = raw.trim();
  if (url === "") return "Enter the web address the data comes from.";
  if (url.startsWith("http://")) return "Use https:// — addresses starting with http:// aren’t allowed.";
  if (!url.startsWith("https://")) return "The address must start with https://";
  const host = /^https:\/\/([^/?#]*)/.exec(url)![1]!;
  if (host === "") return "Add the site after https://, for example https://api.example.com/data";
  if (/\s/.test(host)) {
    return host.includes("{{")
      ? "Bindings in the site address can't contain spaces: write {{user.region}} without spaces"
      : "The site name can’t contain spaces.";
  }
  if (url.length > HTTP_LIMITS.urlLength) return `This address is too long (${url.length} of ${HTTP_LIMITS.urlLength} characters).`;
  return null;
}

export interface DraftCheck {
  name: string | null;
  url: string | null;
  transform: string | null;
  /** "Days shown" of a built-in list. */
  days: string | null;
  /** Problems per header/parameter/item row id. */
  rows: Record<string, string>;
  /** The first row problem in plain words ("Fix header 2: …"); null when every row is fine. */
  rowBlocker: string | null;
  /** The first thing stopping the draft from being saved, in plain words; null when it can be saved. */
  blocker: string | null;
}

/** `taken` = names of the OTHER sources in the widget. */
export function checkDraft(d: SourceDraft, taken: ReadonlySet<string>): DraftCheck {
  if (d.kind === "tracker") return checkTracker(d, taken);
  if (d.kind === "store") return checkStore(d, taken);
  const rows: Record<string, string> = {};
  const position: Record<string, number> = {};
  const seen = new Set<string>();
  const list = d.kind === "http" ? d.headers : d.params;
  for (const [i, r] of list.entries()) {
    position[r.rid] = i + 1;
    if (isBlank(r)) continue;
    const name = r.name.trim();
    const key = d.kind === "http" ? name.toLowerCase() : name;
    if (name === "") rows[r.rid] = d.kind === "http" ? "Give this header a name." : "Give this parameter a name.";
    else if (d.kind === "http" && !HEADER_NAME.test(name)) rows[r.rid] = "Header names use letters, digits and - only.";
    else if (seen.has(key)) rows[r.rid] = d.kind === "http" ? "Another header already has this name." : "Another parameter already has this name.";
    else if (d.kind === "http" && r.value.length > HTTP_LIMITS.headerValueLength) rows[r.rid] = `Values can have at most ${HTTP_LIMITS.headerValueLength} characters.`;
    seen.add(key);
  }
  const check: DraftCheck = {
    name: checkName(d.name, taken),
    url: d.kind === "http" ? checkUrl(d.url) : null,
    days: null,
    transform: d.kind === "http" && d.transform.length > HTTP_LIMITS.transformLength
      ? `Too long (${d.transform.length} of ${HTTP_LIMITS.transformLength} characters).` : null,
    rows,
    rowBlocker: null,
    blocker: null,
  };
  const [rowId, rowProblem] = Object.entries(rows)[0] ?? [];
  if (rowId && rowProblem) check.rowBlocker = `Fix ${d.kind === "http" ? "header" : "parameter"} ${position[rowId]}: ${rowProblem}`;
  check.blocker = check.name ?? check.url ?? check.rowBlocker ?? check.transform;
  if (!check.blocker && d.kind === "http" && d.sample !== undefined && jsonBytes(d.sample) > SAMPLE_MAX_BYTES) {
    check.blocker = "The saved sample is larger than 64 KB. Remove it or test again.";
  }
  if (!check.blocker) {
    // Last line of defence: the schema the API enforces on save.
    const r = schemas.DataSourceRef.safeParse(draftToSource(d));
    if (!r.success) check.blocker = `This source isn’t valid yet: ${r.error.issues[0]?.message ?? "check the fields"}.`;
  }
  return check;
}

// ------------------------------------------------------------------------------------ stale tests

/** Identifies what a test request sends. The name is not part of it: renaming never invalidates a result. */
export function requestSignature(d: HttpDraft): string {
  const http = draftToHttp(d);
  return JSON.stringify([http.url, Object.entries(http.headers ?? {}), http.transform ?? ""]);
}

/** A result is stale once the request has changed since it was made. */
export const isStale = (testedSignature: string | undefined, current: string): boolean => testedSignature !== current;

// ---------------------------------------------------------------------------------- in a definition

export function addSourceBlockedReason(count: number): string | null {
  return count >= MAX_DATA_SOURCES
    ? `A widget can have up to ${MAX_DATA_SOURCES} data sources. Remove one to add another.`
    : null;
}

/** Index of the source being edited: the one at `index` when it still has `id`, else the one with that `id`, else -1. */
export function locateSource(def: Pick<WidgetDefinition, "dataSources">, index: number, id: string): number {
  if (def.dataSources[index]?.id === id) return index;
  return def.dataSources.findIndex((d) => d.id === id);
}

/** Adds the draft as a new source, or replaces the one at `index`. Adding past the maximum returns `def` unchanged. */
export function applyDraft(def: WidgetDefinition, draft: SourceDraft, index: number | null = null): WidgetDefinition {
  const next = draftToSource(draft);
  if (index !== null && index >= 0 && def.dataSources[index]) {
    return { ...def, dataSources: def.dataSources.map((d, i) => (i === index ? next : d)) };
  }
  if (def.dataSources.length >= MAX_DATA_SOURCES) return def;
  return { ...def, dataSources: [...def.dataSources, next] };
}

export function removeSourceAt(def: WidgetDefinition, index: number): WidgetDefinition {
  return { ...def, dataSources: def.dataSources.filter((_, i) => i !== index) };
}

/** Preview issues that belong to the source at `index` (paths like `/dataSources/1/http/transform`). */
export function issuesForSource(issues: readonly ValidationIssue[] | undefined, index: number): ValidationIssue[] {
  const prefix = `/dataSources/${index}`;
  return (issues ?? []).filter((i) => i.path === prefix || i.path.startsWith(`${prefix}/`));
}
