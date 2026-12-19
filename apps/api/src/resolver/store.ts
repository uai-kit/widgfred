import { createHash } from "node:crypto";
import { STORE_LIMITS, type ChoiceItem, type CountItem, type DateItem, type StoreItem, type StoreSourceRef } from "@widgfred/schema";
import { addDays, localDay } from "./tracker.ts";

/** One stored value of a store (as the database keeps it): `day` is the user's local day, `""` for `date` items. */
export interface StoreRow { item: string; day: string; value: string }

export interface StoreOptionData { id: string; label: string; icon?: string; color?: string }

interface ItemBase { id: string; name: string; note: string; icon?: string; color?: string }

export interface CountItemData extends ItemBase {
  kind: "count";
  goal?: number;
  max?: number;
  value: number;
  done: boolean;
  streak: number;
  total: number;
  days: { date: string; value: number }[];
}
export interface ChoiceItemData extends ItemBase {
  kind: "choice";
  options: StoreOptionData[];
  value: string | null;
  option: StoreOptionData | null;
  days: { date: string; value: string | null; color?: string }[];
}
export interface DateItemData extends ItemBase {
  kind: "date";
  date?: string;
  value: string | null;
  daysSince?: number;
  daysUntil?: number;
}
export type StoreItemData = CountItemData | ChoiceItemData | DateItemData;

/** What a built-in values source resolves to (see docs/api.md, "Built-in values"). */
export interface StoreData {
  today: string;
  items: StoreItemData[];
  get: Record<string, StoreItemData>;
}

const DAY_MS = 86_400_000;
/** Safety bound for the made-up sample history (real history ends at the first gap, so it needs none). */
const SAMPLE_STREAK_LIMIT = 3660;

export const isDay = (s: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/** Whole days from `from` to `to` (both `YYYY-MM-DD`). */
const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

export const maxOf = (item: CountItem): number => item.max ?? STORE_LIMITS.defaultMax;

/**
 * A stored raw value read through the item as it is now: undefined when it doesn't fit its kind (count: not a
 * non-negative integer; choice: not an option; date: not a real `YYYY-MM-DD`). Counts are clamped to the current max.
 */
export function readValue(item: StoreItem, raw: string | undefined): number | string | undefined {
  if (raw === undefined) return undefined;
  switch (item.kind) {
    case "count": {
      if (!/^(0|[1-9]\d*)$/.test(raw)) return undefined;
      const n = Number(raw);
      return Number.isSafeInteger(n) ? Math.min(n, maxOf(item)) : undefined;
    }
    case "choice":
      return item.options.some((o) => o.id === raw) ? raw : undefined;
    case "date":
      return isDay(raw) ? raw : undefined;
  }
}

/** The value the item shows: today's value (count 0 when none; choice null), or a date's stored day, else its authored date, else null. */
export function currentValue(item: StoreItem, raw: string | undefined): number | string | null {
  const v = readValue(item, raw);
  if (v !== undefined) return v;
  if (item.kind === "count") return 0;
  if (item.kind === "date") return item.date ?? null;
  return null;
}

/** What a tap does to one item (already checked against the item's kind and options). */
export type StoreOperation = { op: "add"; add: number } | { op: "set"; set: string } | { op: "clear" } | { op: "today" };

/**
 * The stored raw value after applying `operation` to `raw` (undefined: the row goes), and whether anything changed.
 * `today` is the day a date item's `today` sets. `value` is what the activity log shows for the operation.
 * The one place that decides what a tap does, shared by writing it and by resolving what it would look like.
 */
export function applyOperation(
  item: StoreItem, raw: string | undefined, operation: StoreOperation, today: string,
): { changed: boolean; next: string | undefined; value: number | string | null } {
  switch (operation.op) {
    case "add": {
      const current = (readValue(item, raw) as number | undefined) ?? 0;
      const target = Math.min(Math.max(current + operation.add, 0), maxOf(item as CountItem));
      if (target === current) return { changed: false, next: raw, value: target }; // clamped: nothing changes
      return { changed: true, next: target === 0 ? undefined : String(target), value: target };
    }
    case "set":
      if (readValue(item, raw) === operation.set) return { changed: false, next: raw, value: operation.set };
      return { changed: true, next: operation.set, value: operation.set };
    case "clear": // the row goes; a date falls back to its authored date
      return { changed: raw !== undefined, next: undefined, value: null };
    case "today":
      if (raw === today) return { changed: false, next: raw, value: today };
      return { changed: true, next: today, value: today };
  }
}

/** A stored raw value as the JSON text `store_requests` keeps (`null` for none). */
export const encodeRaw = (raw: string | undefined): string =>
  raw === undefined ? "null" : /^(0|[1-9]\d*)$/.test(raw) && Number.isSafeInteger(Number(raw)) ? raw : JSON.stringify(raw);

/** The reverse of {@link encodeRaw}. */
export function decodeRaw(text: string): string | undefined {
  const v: unknown = JSON.parse(text);
  return v === null ? undefined : String(v);
}

const hashOf = (itemId: string, day: string): number => createHash("sha256").update(`${itemId}|${day}`).digest().readUInt32BE(0);

/** Made-up stored values for sample data, fixed by (item id, date) alone. */
function sampleRaw(item: StoreItem, day: string, today: string): string | undefined {
  const h = hashOf(item.id, day);
  switch (item.kind) {
    case "count": return String(Math.min(h % ((item.goal ?? 5) + 2), maxOf(item)));
    case "choice": return h % 100 < 20 ? undefined : item.options[(h >>> 8) % item.options.length]!.id;
    case "date": return day === "" && item.date === undefined ? addDays(today, -12) : undefined;
  }
}

const optionData = (o: ChoiceItem["options"][number]): StoreOptionData => ({
  id: o.id, label: o.label, ...(o.icon !== undefined && { icon: o.icon }), ...(o.color !== undefined && { color: o.color }),
});

/**
 * Resolves a built-in values source for one user. `rows` are all the stored values of the store (live mode); sample
 * mode ignores them. `days` is the history length: the last `days` days up to and including today, oldest first.
 * `total` sums that history; `streak` follows every stored day.
 */
export function buildStoreData(
  store: StoreSourceRef["store"],
  opts: { nowMs: number; timeZone: string; rows?: StoreRow[] },
): StoreData {
  const today = localDay(opts.nowMs, opts.timeZone);
  const length = store.days ?? STORE_LIMITS.defaultDays;
  const series: string[] = [];
  for (let i = length - 1; i >= 0; i--) series.push(addDays(today, -i));

  const stored = new Map<string, Map<string, string>>();
  for (const { item, day, value } of opts.rows ?? []) {
    if (!stored.has(item)) stored.set(item, new Map());
    stored.get(item)!.set(day, value);
  }
  const sample = opts.rows === undefined;

  const items = store.items.map((item): StoreItemData => {
    const raw = (day: string): string | undefined => (sample ? sampleRaw(item, day, today) : stored.get(item.id)?.get(day));
    const base: ItemBase = {
      id: item.id, name: item.name, note: item.note ?? "",
      ...(item.icon !== undefined && { icon: item.icon }), ...(item.color !== undefined && { color: item.color }),
    };
    if (item.kind === "count") return countData(item, base, raw, series, today, sample);
    if (item.kind === "choice") return choiceData(item, base, raw, series, today);
    return dateData(item, base, raw, today);
  });
  return { today, items, get: Object.fromEntries(items.map((i) => [i.id, i])) };
}

function countData(
  item: CountItem, base: ItemBase, raw: (day: string) => string | undefined, series: string[], today: string, sample: boolean,
): CountItemData {
  const valueOn = (day: string): number => (readValue(item, raw(day)) as number | undefined) ?? 0;
  const reached = (day: string): boolean => (item.goal !== undefined ? valueOn(day) >= item.goal : valueOn(day) > 0);
  const value = valueOn(today);
  // A day that isn't over yet doesn't break the streak: count from yesterday while today is below its target.
  let cursor = reached(today) ? today : addDays(today, -1);
  let streak = 0;
  while (reached(cursor) && streak < (sample ? SAMPLE_STREAK_LIMIT : Infinity)) {
    streak++;
    cursor = addDays(cursor, -1);
  }
  const days = series.map((date) => ({ date, value: valueOn(date) }));
  return {
    ...base,
    kind: "count",
    ...(item.goal !== undefined && { goal: item.goal }),
    ...(item.max !== undefined && { max: item.max }),
    value,
    done: item.goal !== undefined && value >= item.goal,
    streak,
    total: days.reduce((sum, d) => sum + d.value, 0),
    days,
  };
}

function choiceData(item: ChoiceItem, base: ItemBase, raw: (day: string) => string | undefined, series: string[], today: string): ChoiceItemData {
  const optionOn = (day: string) => {
    const id = readValue(item, raw(day)) as string | undefined;
    return id === undefined ? null : item.options.find((o) => o.id === id) ?? null;
  };
  const current = optionOn(today);
  return {
    ...base,
    kind: "choice",
    options: item.options.map(optionData),
    value: current?.id ?? null,
    option: current ? optionData(current) : null,
    days: series.map((date) => {
      const o = optionOn(date);
      return { date, value: o?.id ?? null, ...(o?.color !== undefined && { color: o.color }) };
    }),
  };
}

function dateData(item: DateItem, base: ItemBase, raw: (day: string) => string | undefined, today: string): DateItemData {
  const value = (currentValue(item, raw("")) as string | null);
  return {
    ...base,
    kind: "date",
    ...(item.date !== undefined && { date: item.date }),
    value,
    ...(value !== null && value <= today && { daysSince: daysBetween(value, today) }),
    ...(value !== null && value >= today && { daysUntil: daysBetween(today, value) }),
  };
}
