// Pure logic behind the add/edit data source modal: a LOCAL draft of one source (with stable row ids for headers and
// parameters), its validation, name suggestion, "stale test result" detection and applying it to a definition.
import {
  HTTP_LIMITS, MAX_DATA_SOURCES, isHttpSource, schemas,
  type DataSourceRef, type HttpRequest, type ValidationIssue, type WidgetDefinition,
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
export type SourceDraft = HttpDraft | RegisteredDraft;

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
  /** Problems per header/parameter row id. */
  rows: Record<string, string>;
  /** The first row problem in plain words ("Fix header 2: …"); null when every row is fine. */
  rowBlocker: string | null;
  /** The first thing stopping the draft from being saved, in plain words; null when it can be saved. */
  blocker: string | null;
}

/** `taken` = names of the OTHER sources in the widget. */
export function checkDraft(d: SourceDraft, taken: ReadonlySet<string>): DraftCheck {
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
