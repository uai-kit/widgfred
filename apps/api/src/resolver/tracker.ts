import { createHash } from "node:crypto";
import type { TrackerSourceRef } from "@widgfred/schema";

/** What a built-in list resolves to (see docs/api.md, "Built-in lists"). */
export interface TrackerData {
  today: string;
  items: TrackerItemData[];
}

export interface TrackerItemData {
  id: string;
  name: string;
  note: string;
  icon?: string;
  color?: string;
  doneToday: boolean;
  streak: number;
  total: number;
  days: { date: string; done: boolean }[];
}

/** Stored check-ins of one list: which item was done on which day (`YYYY-MM-DD` in the user's time zone). */
export interface Checkin { item: string; day: string }

export const DEFAULT_DAYS = 168;
const DAY_MS = 86_400_000;
/** Safety bound for the made-up sample history (real history ends at the first gap, so it needs none). */
const SAMPLE_STREAK_LIMIT = 3660;

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const options: Intl.DateTimeFormatOptions = { year: "numeric", month: "2-digit", day: "2-digit" };
  try {
    return new Intl.DateTimeFormat("en-CA", { ...options, timeZone });
  } catch {
    return new Intl.DateTimeFormat("en-CA", { ...options, timeZone: "UTC" }); // an unknown zone must not break resolving
  }
}

function dayIn(format: Intl.DateTimeFormat, ms: number): string {
  const parts = Object.fromEntries(format.formatToParts(ms).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** The calendar date (`YYYY-MM-DD`) at instant `ms` in `timeZone`. */
export const localDay = (ms: number, timeZone: string): string => dayIn(formatterFor(timeZone), ms);

/** The first instant (ms) of the day after `ms`'s day in `timeZone`. Found by search, so DST changes need no special case. */
export function nextMidnight(ms: number, timeZone: string): number {
  const format = formatterFor(timeZone);
  const today = dayIn(format, ms);
  // No day is longer than 25 hours, so the date has changed by then.
  let lo = ms;
  let hi = ms + 25 * 3_600_000;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (dayIn(format, mid) === today) lo = mid;
    else hi = mid;
  }
  return hi;
}

const utcMs = (day: string): number => Date.parse(`${day}T00:00:00Z`);
export const addDays = (day: string, n: number): string => new Date(utcMs(day) + n * DAY_MS).toISOString().slice(0, 10);

/** The Monday on or before `day`. */
function mondayOnOrBefore(day: string): string {
  const weekday = new Date(utcMs(day)).getUTCDay(); // 0 = Sunday
  return addDays(day, -((weekday + 6) % 7));
}

/** Made-up check-ins for sample data: about 60% of the days, fixed by (item id, date) alone. */
export function sampleDone(itemId: string, day: string): boolean {
  const digest = createHash("sha256").update(`${itemId}|${day}`).digest();
  return digest.readUInt32BE(0) % 100 < 60;
}

/**
 * Resolves a built-in list for one user. `checkins` are all the stored check-ins of the list (live mode); sample mode
 * ignores them. The series covers the Monday on or before `today − days + 1` through today, so a 7-row grid filled
 * column by column lines up weekdays. `total` counts that series; `streak` follows every stored day.
 */
export function buildTrackerData(
  tracker: TrackerSourceRef["tracker"],
  opts: { nowMs: number; timeZone: string; checkins?: Checkin[] },
): TrackerData {
  const today = localDay(opts.nowMs, opts.timeZone);
  const days = tracker.days ?? DEFAULT_DAYS;
  const start = mondayOnOrBefore(addDays(today, -(days - 1)));
  const series: string[] = [];
  for (let d = start; d <= today; d = addDays(d, 1)) series.push(d);

  const stored = new Map<string, Set<string>>();
  for (const { item, day } of opts.checkins ?? []) {
    if (!stored.has(item)) stored.set(item, new Set());
    stored.get(item)!.add(day);
  }

  const items = tracker.items.map((item): TrackerItemData => {
    const sample = opts.checkins === undefined;
    const done = (day: string): boolean => (sample ? sampleDone(item.id, day) : stored.get(item.id)?.has(day) ?? false);
    const doneToday = done(today);
    // A day that isn't over yet doesn't break the streak: count from yesterday while today is still open.
    let cursor = doneToday ? today : addDays(today, -1);
    let streak = 0;
    while (done(cursor) && streak < (sample ? SAMPLE_STREAK_LIMIT : Infinity)) {
      streak++;
      cursor = addDays(cursor, -1);
    }
    const marked = series.map((date) => ({ date, done: done(date) }));
    return {
      id: item.id,
      name: item.name,
      note: item.note ?? "",
      ...(item.icon !== undefined && { icon: item.icon }),
      ...(item.color !== undefined && { color: item.color }),
      doneToday,
      streak,
      total: marked.filter((d) => d.done).length,
      days: marked,
    };
  });
  return { today, items };
}
