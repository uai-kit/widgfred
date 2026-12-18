// "Show a list of data": what lists can be offered, which fields of an item to suggest, and the node that is inserted.
// Pure, so every rule here is unit-tested; ListModal only wires them to a form.
import type { AuthoredNode, Repeat } from "@widgfred/schema";
import { evalPath, flattenScope, repeatContext, scopeForNode, type ScopeField } from "./scope.ts";
import { bareExpression, childrenOf, getAt, insertionPoint, isContainerType, type Path } from "./tree.ts";

// ------------------------------------------------------------------------------------------ choices

export interface ListChoice {
  /** The expression to repeat over, without braces, e.g. `result.data.items`. */
  path: string;
  /** e.g. "20 items" */
  sample: string;
}

/**
 * The lists a user can pick: every list in scope. Lists found inside a list's first item (`items[0].tags`) are left
 * out; they only exist per item, and show up as `item.tags` when the list goes inside a repeat.
 */
export function listChoices(fields: readonly ScopeField[]): ListChoice[] {
  return fields.filter((f) => f.type === "array" && !f.path.includes("[")).map((f) => ({ path: f.path, sample: f.sample }));
}

/** The first `n` items of the list an expression points at. One object counts as one item; nothing as none. */
export function sampleItems(context: unknown, items: string, n: number): unknown[] {
  const v = evalPath(context, items);
  if (v === undefined || v === null) return [];
  return (Array.isArray(v) ? v : [v]).slice(0, n);
}

/** Paths of the item's values that are not text (numbers, yes/no): they need turning into text to be shown. */
export function nonTextFields(sampleItem: unknown): string[] {
  return itemFields(sampleItem).filter((f) => f.type !== "string").map((f) => f.path);
}

/** The single values of an item (`title`, `user.name`) that a row can show. Lists inside the item are skipped. */
export function itemFields(sampleItem: unknown): ScopeField[] {
  return flattenScope(sampleItem, { maxDepth: 4 }).filter(
    (f) => f.path !== "" && !f.path.includes("[") && (f.type === "string" || f.type === "number" || f.type === "boolean"),
  );
}

// ----------------------------------------------------------------------------------------- suggestions

export interface RowFields {
  title?: string;
  detail?: string;
  value?: string;
}

const leafOf = (path: string) => path.split(".").pop()!.replace(/`/g, "");
const TECHNICAL = /^(id|uuid|guid|key|slug|index|url|uri|href|link|image|img|icon|thumbnail|avatar)$|(_id|Id|ID|_url|Url|URL|_uuid)$/;
const TITLE_EXACT = /^(title|name|label|headline|text)$/i;
const TITLE_ENDING = /(title|name|label|headline)$/i;
const DETAIL_NAME = /^(subtitle|description|summary|author|by|byline|source|host|snippet|excerpt|category|location|company|artist)$/i;
const DATE_NAME = /(date|time|_at|At)$/;
const DATE_VALUE = /^\d{4}-\d{2}-\d{2}/;
const VALUE_NAME = /^(price|score|temp|temperature|count|value|points|total|amount|rating|cost|balance|quantity|qty|change|high|low)$/i;

/**
 * Starting choices for a row, from the first item. Title: the first text named like title/name/label/headline/text, else
 * the first text. Detail: another text such as a subtitle, description or author, else a date, else the next text. Value:
 * the first number named like price/score/temp/count, else the first number. Ids and web addresses are not suggested.
 */
export function suggestRowFields(sampleItem: unknown): RowFields {
  const fields = itemFields(sampleItem);
  const strings = fields.filter((f) => f.type === "string");
  const readable = strings.filter((f) => !TECHNICAL.test(leafOf(f.path)) && !/^https?:\/\//i.test(f.sample));
  const pool = readable.length > 0 ? readable : strings;
  const out: RowFields = {};

  const title =
    pool.find((f) => TITLE_EXACT.test(leafOf(f.path))) ?? pool.find((f) => TITLE_ENDING.test(leafOf(f.path))) ?? pool[0];
  if (title) out.title = title.path;

  const rest = readable.filter((f) => f !== title);
  const detail =
    rest.find((f) => DETAIL_NAME.test(leafOf(f.path))) ??
    rest.find((f) => DATE_NAME.test(leafOf(f.path)) || DATE_VALUE.test(f.sample)) ??
    rest[0];
  if (detail) out.detail = detail.path;

  const numbers = fields.filter((f) => f.type === "number" && !TECHNICAL.test(leafOf(f.path)));
  const value = numbers.find((f) => VALUE_NAME.test(leafOf(f.path))) ?? numbers[0];
  if (value) out.value = value.path;
  return out;
}

/** `item`, or `item2`, `item3`… when an outer repeat (or a data source) already uses the name. */
export function uniqueItemName(taken: Iterable<string>, base = "item"): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base}${n}`)) return `${base}${n}`;
}

// ------------------------------------------------------------------------------------------- the node

export interface ListSpec {
  /** The list, with or without `{{ }}`. */
  items: string;
  /** What each item is called; default `item`. */
  as?: string;
  /** How many to show; null or undefined shows all of them. */
  limit?: number | null;
  /** Fields of one item (`title`, `user.name`); leave out to skip. */
  title?: string;
  detail?: string;
  value?: string;
  /** A screen scrolls and has room, so rows are roomier and divided by a line. */
  inScreen?: boolean;
  /** Which of those fields are not text (see `nonTextFields`): a Text needs a string, so they are converted with $string(). */
  nonText?: readonly string[];
}

/** Secondary text as a light/dark pair: the plain `secondary` colour is too faint on a white widget. */
const MUTED = { light: "#6C6C70", dark: "#AEAEB2" };

/** Default for "How many to show": widgets are small, screens scroll. */
export const DEFAULT_WIDGET_LIMIT = 5;
export const MAX_LIST_LIMIT = 50;

/**
 * One row per item: [title over detail] · space · value. A column that repeats its single child, so the row is
 * repeated for each item. With nothing to pick (a list of plain values) the row shows the item itself.
 */
export function buildListNode(spec: ListSpec): AuthoredNode {
  const as = spec.as || "item";
  const screen = spec.inScreen === true;
  const bind = (field: string) => (spec.nonText?.includes(field) ? `{{ $string(${as}.${field}) }}` : `{{ ${as}.${field} }}`);
  const items = /^\s*\{\{[\s\S]*\}\}\s*$/.test(spec.items) ? spec.items.trim() : `{{ ${spec.items.trim()} }}`;
  const nothing = !spec.title && !spec.detail && !spec.value;

  const text: AuthoredNode[] = [];
  if (spec.title || nothing) {
    text.push({
      type: "Text", text: nothing ? `{{ ${as} }}` : bind(spec.title!), font: screen ? "headline" : "subheadline",
      ...(screen ? {} : { weight: "semibold" }), lineLimit: 1,
    });
  }
  if (spec.detail) text.push({ type: "Text", text: bind(spec.detail), font: "caption", color: MUTED, lineLimit: 1 });

  const row: AuthoredNode[] = [];
  if (text.length > 0) row.push({ type: "VStack", align: "leading", spacing: 1, children: text });
  if (spec.value) {
    row.push({ type: "Spacer", minLength: 4 });
    row.push({ type: "Text", text: bind(spec.value), font: screen ? "body" : "subheadline", weight: "semibold", monospacedDigit: true, lineLimit: 1 });
  }

  const repeat: Repeat = { items, as };
  if (typeof spec.limit === "number") repeat.limit = spec.limit;

  const children: AuthoredNode[] = [
    {
      type: "HStack", spacing: 8, frame: { maxWidth: "infinity" }, ...(screen ? { padding: { vertical: 6 } } : {}), children: row,
    },
  ];
  if (screen) children.push({ type: "Divider" });

  return {
    type: "VStack", align: "leading", spacing: screen ? 0 : 6, frame: { maxWidth: "infinity", alignment: "leading" }, repeat, children,
  };
}

// -------------------------------------------------------------------------------------------- the form

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

export interface ListInput {
  items: string;
  name: string;
  limitMode: "all" | "first";
  limitText: string;
  /** The items have fields to pick from (so at least one must be chosen). */
  hasFields: boolean;
  title: string;
  detail: string;
  value: string;
}

/** The limit the form asks for: null for All, a number, or undefined when it isn't valid. */
export function parseLimit(mode: "all" | "first", text: string): number | null | undefined {
  if (mode === "all") return null;
  const n = Number(text.trim());
  return text.trim() !== "" && Number.isInteger(n) && n >= 1 && n <= MAX_LIST_LIMIT ? n : undefined;
}

/** Why "Add list" can't be pressed yet, in plain words; null when it can. */
export function checkListInput(i: ListInput): string | null {
  if (i.items.trim() === "") return "Pick a list first.";
  if (!IDENTIFIER.test(i.name)) return "Give each item a name that starts with a letter, like item.";
  if (parseLimit(i.limitMode, i.limitText) === undefined) return `“How many to show” must be a whole number between 1 and ${MAX_LIST_LIMIT}.`;
  if (i.hasFields && !i.title && !i.detail && !i.value) return "Pick at least one thing for each row to show.";
  return null;
}

// ------------------------------------------------------------------------------------------- placement

/**
 * Where a list goes when it is added from the data tree (the user isn't looking at the layers): the selected container,
 * else the root when that is a container. Null when neither can take children.
 */
export function listAnchor(def: unknown, selected: Path, root: Path): Path | null {
  const type = (p: Path) => (getAt(def, p) as { type?: unknown } | undefined)?.type;
  if (isContainerType(type(selected))) return selected;
  return isContainerType(type(root)) ? root : null;
}

export interface ListContext {
  /** Where the new node would sit (it reads the data of every repeat around it). */
  at: Path;
  choices: ListChoice[];
  /** What an expression can read there, for the sketch and the field pickers. */
  context: Record<string, unknown>;
  /** Names an item should not take: outer repeat names and data sources. */
  takenNames: string[];
  inScreen: boolean;
}

/** Everything the list form needs to know about the place a list is inserted at (`anchor`, as for `insertNear`). */
export function listContext(def: unknown, anchor: Path, scope: unknown, base: ScopeField[]): ListContext {
  const point = insertionPoint(def, anchor);
  const at: Path = point ? [...point.parent, "children", point.index ?? childrenOf(getAt(def, point.parent)).length] : anchor;
  const { ctx, names } = repeatContext(def, at, scope);
  const sources = (def as { dataSources?: { id?: unknown }[] } | undefined)?.dataSources ?? [];
  const ids = sources.map((s) => s.id).filter((id): id is string => typeof id === "string");
  return {
    at,
    choices: listChoices(scopeForNode(def, at, scope, base)),
    context: ctx,
    takenNames: [...names, ...ids],
    inScreen: at[0] === "screens",
  };
}

// ------------------------------------------------------------------------------------------- labels

/** "Repeats for each item in result.data.items (max 5)" */
export function repeatSummary(rep: { items?: unknown; limit?: unknown }): string {
  const items = typeof rep.items === "string" ? bareExpression(rep.items) : "";
  const max = typeof rep.limit === "number" ? ` (max ${rep.limit})` : "";
  return items ? `Repeats for each item in ${items}${max}` : "Repeats for each item in a list (not chosen yet)";
}
