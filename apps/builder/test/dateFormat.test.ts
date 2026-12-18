import { describe, expect, it } from "vitest";
import { formatDateStyle, formatOffset, formatRelative, formatTimer, tickInterval } from "../src/lib/dateFormat.ts";

const NOW = Date.parse("2026-12-18T10:00:00Z");
const at = (secondsFromNow: number) => new Date(NOW + secondsFromNow * 1000).toISOString();
const opts = { locale: "en-US", timeZone: "UTC" };

describe("timer", () => {
  it("counts down m:ss", () => expect(formatDateStyle("timer", at(125), NOW)).toBe("2:05"));
  it("uses h:mm:ss past an hour", () => expect(formatTimer(3 * 3600 + 5 * 60 + 9)).toBe("3:05:09"));
  it("counts up once the date has passed", () => expect(formatDateStyle("timer", at(-42), NOW)).toBe("0:42"));
});

describe("relative / offset", () => {
  it("formats minutes", () => expect(formatDateStyle("relative", at(300), NOW)).toBe("5 min"));
  it("formats the past the same way", () => expect(formatDateStyle("relative", at(-300), NOW)).toBe("5 min"));
  it("formats hours and days", () => {
    expect(formatRelative(3600 + 5 * 60)).toBe("1 hr 5 min");
    expect(formatRelative(2 * 3600)).toBe("2 hr");
    expect(formatRelative(86400)).toBe("1 day");
    expect(formatRelative(3 * 86400)).toBe("3 days");
  });
  it("says now when within seconds", () => expect(formatRelative(10)).toBe("now"));
  it("signs the offset", () => {
    expect(formatOffset(300)).toBe("+5 min");
    expect(formatOffset(-300)).toBe("-5 min");
    expect(formatDateStyle("offset", at(-120), NOW)).toBe("-2 min");
  });
});

describe("time / date", () => {
  it("renders the time in the given zone", () => expect(formatDateStyle("time", "2026-12-18T09:05:00Z", NOW, opts)).toMatch(/^9:05\sAM$/));
  it("renders a long date", () => expect(formatDateStyle("date", "2026-12-18T09:05:00Z", NOW, opts)).toBe("December 18, 2026"));
  it("defaults to the date style", () => expect(formatDateStyle(undefined, "2026-12-18T09:05:00Z", NOW, opts)).toBe("December 18, 2026"));
});

describe("bad input", () => {
  it("returns an empty string for an unparseable date", () => {
    expect(formatDateStyle("timer", "not a date", NOW)).toBe("");
    expect(formatDateStyle("timer", undefined, NOW)).toBe("");
    expect(formatDateStyle("timer", "", NOW)).toBe("");
  });
  it("ticks every second only for timers", () => {
    expect(tickInterval("timer")).toBe(1000);
    expect(tickInterval("time")).toBeGreaterThan(1000);
  });
});
