// Live date styles for Text nodes (`date` + `dateStyle`). The device renders these itself, so the
// widget stays correct without a refresh; the preview mimics them with a 1 s ticker.
import type { DateStyle } from "@widgfred/schema";

export interface DateFormatOptions {
  locale?: string;
  timeZone?: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** `m:ss` or `h:mm:ss`, no sign: it counts down to the date, then up from it. */
export function formatTimer(diffSeconds: number): string {
  const total = Math.floor(Math.abs(diffSeconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** "5 min", "1 hr 5 min", "2 days", "now" (absolute distance, no sign). */
export function formatRelative(diffSeconds: number): string {
  const total = Math.floor(Math.abs(diffSeconds));
  if (total < 45) return "now";
  const minutes = Math.round(total / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const restMin = minutes % 60;
  if (hours < 24) return restMin ? `${hours} hr ${restMin} min` : `${hours} hr`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"}`;
}

/** Signed distance: "+5 min" when the date is in the future, "-5 min" in the past. */
export function formatOffset(diffSeconds: number): string {
  const rel = formatRelative(diffSeconds);
  if (rel === "now") return rel;
  return `${diffSeconds >= 0 ? "+" : "-"}${rel}`;
}

export function parseDate(value: string | number | Date | undefined): Date | undefined {
  if (value === undefined || value === "") return undefined;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** Renders a date in one of the five SwiftUI-like styles. Returns "" for an unparseable date. */
export function formatDateStyle(
  style: DateStyle | undefined,
  date: string | number | Date | undefined,
  now: number | Date,
  opts: DateFormatOptions = {},
): string {
  const d = parseDate(date);
  if (!d) return "";
  const nowMs = now instanceof Date ? now.getTime() : now;
  const diff = (d.getTime() - nowMs) / 1000;
  switch (style ?? "date") {
    case "timer":
      return formatTimer(diff);
    case "relative":
      return formatRelative(diff);
    case "offset":
      return formatOffset(diff);
    case "time":
      return new Intl.DateTimeFormat(opts.locale, { timeStyle: "short", timeZone: opts.timeZone }).format(d);
    case "date":
    default:
      return new Intl.DateTimeFormat(opts.locale, { dateStyle: "long", timeZone: opts.timeZone }).format(d);
  }
}

/** Milliseconds until the text needs re-rendering: the timer ticks every second, the rest less often. */
export function tickInterval(style: DateStyle | undefined): number {
  return style === "timer" ? 1000 : style === "relative" || style === "offset" ? 15_000 : 60_000;
}
