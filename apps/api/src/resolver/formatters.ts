// Custom binding functions ($number, $currency, …). They format with the *user's* locale and time zone,
// because the device only renders strings: all formatting happens here, on the server.

type DateStyle = "short" | "medium" | "long";
const DATE_STYLES: readonly string[] = ["short", "medium", "long"];

function asNumber(fn: string, v: unknown): number {
  if (typeof v !== "number" || Number.isNaN(v)) throw new Error(`$${fn}() expects a number, got ${typeof v}`);
  return v;
}

function asDate(fn: string, v: unknown): Date {
  const d = new Date(typeof v === "string" ? v : NaN);
  if (Number.isNaN(d.getTime())) throw new Error(`$${fn}() expects an ISO 8601 date string`);
  return d;
}

/** Each function returns `undefined` for an `undefined` input so an absent value drops the prop instead of failing. */
export function createFormatters(locale: string, timeZone: string) {
  const fmt = (options: Intl.NumberFormatOptions) => new Intl.NumberFormat(locale, options);
  return {
    number(n?: number, digits?: number): string | undefined {
      if (n === undefined) return undefined;
      const options: Intl.NumberFormatOptions =
        digits === undefined ? {} : { minimumFractionDigits: digits, maximumFractionDigits: digits };
      return fmt(options).format(asNumber("number", n));
    },
    currency(n?: number, code?: string): string | undefined {
      if (n === undefined) return undefined;
      if (typeof code !== "string") throw new Error("$currency() needs a currency code such as 'EUR'");
      return fmt({ style: "currency", currency: code }).format(asNumber("currency", n));
    },
    percent(n?: number): string | undefined {
      if (n === undefined) return undefined;
      return fmt({ style: "percent", maximumFractionDigits: 0 }).format(asNumber("percent", n));
    },
    /** 1200 → "1.2K" */
    compact(n?: number): string | undefined {
      if (n === undefined) return undefined;
      return fmt({ notation: "compact", compactDisplay: "short", maximumFractionDigits: 1 }).format(asNumber("compact", n));
    },
    date(iso?: string, style: string = "medium"): string | undefined {
      if (iso === undefined) return undefined;
      if (!DATE_STYLES.includes(style)) throw new Error("$date() style must be short, medium or long");
      return new Intl.DateTimeFormat(locale, { dateStyle: style as DateStyle, timeZone }).format(asDate("date", iso));
    },
    time(iso?: string): string | undefined {
      if (iso === undefined) return undefined;
      return new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone }).format(asDate("time", iso));
    },
  };
}
