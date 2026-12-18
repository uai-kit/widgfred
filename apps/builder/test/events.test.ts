import { describe, expect, it } from "vitest";
import { pairPushLatencies, type EventLogEntry } from "../src/lib/events.ts";
import { countdown, formatLatency, isExpired, parsePairUrl, timeAgo } from "../src/lib/format.ts";

const ev = (id: number, at: string, type: string, deviceId?: string): EventLogEntry => ({ id, at, type, deviceId, detail: {} });

describe("pairPushLatencies", () => {
  it("pairs a push with the next fetch on the same device (newest-first input)", () => {
    const events = [
      ev(4, "2026-12-18T10:00:03.200Z", "snapshot.fetched", "d1"),
      ev(3, "2026-12-18T10:00:00.000Z", "push.sent", "d1"),
      ev(2, "2026-12-18T09:59:59.000Z", "push.scheduled", "d1"),
      ev(1, "2026-12-18T09:59:58.000Z", "event.received"),
    ];
    expect(pairPushLatencies(events)).toEqual([{ pushId: 3, fetchId: 4, ms: 3200 }]);
  });

  it("does not cross devices", () => {
    const events = [
      ev(2, "2026-12-18T10:00:02Z", "snapshot.fetched", "d2"),
      ev(1, "2026-12-18T10:00:00Z", "push.sent", "d1"),
    ];
    expect(pairPushLatencies(events)).toEqual([]);
  });

  it("ignores a fetch that came before the push", () => {
    const events = [
      ev(2, "2026-12-18T10:00:00Z", "push.sent", "d1"),
      ev(1, "2026-12-18T09:59:00Z", "snapshot.fetched", "d1"),
    ];
    expect(pairPushLatencies(events)).toEqual([]);
  });

  it("stops at the next push on the same device", () => {
    const events = [
      ev(4, "2026-12-18T10:00:12Z", "snapshot.fetched", "d1"),
      ev(3, "2026-12-18T10:00:10Z", "push.sent", "d1"),
      ev(2, "2026-12-18T10:00:05Z", "push.sent", "d1"),
    ];
    expect(pairPushLatencies(events)).toEqual([{ pushId: 3, fetchId: 4, ms: 2000 }]);
  });

  it("pairs only the first fetch after a push", () => {
    const events = [
      ev(3, "2026-12-18T10:00:09Z", "snapshot.fetched", "d1"),
      ev(2, "2026-12-18T10:00:02Z", "snapshot.fetched", "d1"),
      ev(1, "2026-12-18T10:00:00Z", "push.sent", "d1"),
    ];
    expect(pairPushLatencies(events)).toEqual([{ pushId: 1, fetchId: 2, ms: 2000 }]);
  });

  it("drops fetches too long after the push", () => {
    const events = [
      ev(2, "2026-12-18T11:00:00Z", "snapshot.fetched", "d1"),
      ev(1, "2026-12-18T10:00:00Z", "push.sent", "d1"),
    ];
    expect(pairPushLatencies(events)).toEqual([]);
    expect(pairPushLatencies(events, 2 * 3600_000)).toHaveLength(1);
  });

  it("treats a same-millisecond fetch as following the push", () => {
    const events = [
      ev(2, "2026-12-18T10:00:00Z", "snapshot.fetched", "d1"),
      ev(1, "2026-12-18T10:00:00Z", "push.sent", "d1"),
    ];
    expect(pairPushLatencies(events)).toEqual([{ pushId: 1, fetchId: 2, ms: 0 }]);
  });
});

describe("format helpers", () => {
  const now = Date.parse("2026-12-18T10:00:00Z");
  it("timeAgo", () => {
    expect(timeAgo(null, now)).toBe("never");
    expect(timeAgo("2026-12-18T09:59:58Z", now)).toBe("just now");
    expect(timeAgo("2026-12-18T09:59:30Z", now)).toBe("30 s ago");
    expect(timeAgo("2026-12-18T09:55:00Z", now)).toBe("5 min ago");
    expect(timeAgo("2026-12-18T07:00:00Z", now)).toBe("3 hr ago");
    expect(timeAgo("2026-12-16T10:00:00Z", now)).toBe("2 days ago");
  });
  it("formatLatency", () => {
    expect(formatLatency(850)).toBe("850 ms");
    expect(formatLatency(3200)).toBe("3.2 s");
    expect(formatLatency(125_000)).toBe("2 min 5 s");
  });
  it("countdown", () => {
    expect(countdown("2026-12-18T10:04:32Z", now)).toBe("4:32");
    expect(countdown("2026-12-18T09:00:00Z", now)).toBe("0:00");
    expect(isExpired("2026-12-18T09:00:00Z", now)).toBe(true);
    expect(isExpired("2026-12-18T10:00:01Z", now)).toBe(false);
  });
  it("parsePairUrl extracts the code and the api url", () => {
    const url = `widgfred://pair?code=ABCD2345&api=${encodeURIComponent("http://192.168.1.20:8787")}`;
    expect(parsePairUrl(url)).toEqual({ code: "ABCD2345", api: "http://192.168.1.20:8787" });
    expect(parsePairUrl("widgfred://pair")).toEqual({ code: null, api: null });
  });
});
