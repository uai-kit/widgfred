import { describe, expect, it } from "vitest";
import { TEMPLATES, type ValidationIssue, type WidgetDefinition } from "@widgfred/schema";
import { DEMO_USER } from "../src/db.ts";
import { createResolver, type CheckinReader } from "../src/resolver/index.ts";
import { localDay, nextMidnight } from "../src/resolver/tracker.ts";
import { createSources } from "../src/sources/index.ts";
import type { Clock, User } from "../src/types.ts";
import { countEvents, events, makeHarness, pairDevice, placeWidget, publish, type Harness } from "./helpers.ts";

// 2026-12-18 23:30 UTC = 2026-12-19 00:30 (Saturday) in Madrid, 2026-12-18 15:30 (Friday) in Los Angeles.
const T0 = Date.UTC(2026, 11, 18, 23, 30);

/** Fixed time; timers run on the real event loop so debounced pushes still fire. */
const testClock = (start = T0): Clock & { set(ms: number): void } => {
  let t = start;
  return {
    now: () => t,
    set: (ms) => void (t = ms),
    setTimeout(fn, ms) {
      const h = setTimeout(fn, Math.min(ms, 0));
      return () => clearTimeout(h);
    },
  };
};

const user = (timeZone: string): User => ({ ...DEMO_USER, timeZone });
const json = async (res: Response) => (await res.json()) as any;

const ITEMS = [{ id: "run", name: "Run", note: "5 km", icon: "check", color: "#34C759" }, { id: "read", name: "Read" }];

function trackerDefinition(extra: Partial<WidgetDefinition> & { days?: number; fallbackIntervalMinutes?: number } = {}): WidgetDefinition {
  const { days, fallbackIntervalMinutes = 60, ...rest } = extra;
  return {
    schemaVersion: 1,
    id: "wd_t",
    name: "Habits",
    dataSources: [{ id: "habits", tracker: { items: ITEMS, ...(days !== undefined && { days }) } }],
    refresh: { mode: "interval", minIntervalMinutes: 15, fallbackIntervalMinutes },
    families: {
      systemSmall: {
        root: {
          type: "VStack",
          repeat: { items: "{{ habits.items }}" },
          children: [
            { type: "Text", text: "{{ item.name }}", color: "primary", check: { list: "habits", item: "{{ item.id }}" } },
            { type: "Heatmap", values: "{{ item.days.done }}", color: "{{ item.color }}" },
          ],
        },
      },
    },
    ...rest,
  } as WidgetDefinition;
}

const noCheckins: CheckinReader = { list: () => [] };

function resolverWith(clock: Clock, checkins: CheckinReader = noCheckins) {
  const h = makeHarness();
  const sources = createSources({ webAppUrl: h.config.webAppUrl, serviceToken: h.config.serviceToken, timeoutMs: 1000, fetch: fetch, clock });
  return createResolver({ sources, clock, checkins });
}

async function tracked(
  opts: { tz?: string; now?: number; mode?: "sample" | "live"; days?: number; rows?: { item: string; day: string }[] } = {},
) {
  const clock = testClock(opts.now ?? T0);
  const calls: unknown[][] = [];
  const reader: CheckinReader = { list: (...args) => (calls.push(args), (opts.rows ?? []).map((r) => ({ ...r }))) };
  const resolver = resolverWith(clock, reader);
  const definition = trackerDefinition({ days: opts.days });
  const out = await resolver.resolve({ definition, version: 1, user: user(opts.tz ?? "Europe/Madrid"), data: opts.mode ?? "live" });
  const data = out.scope.habits as { today: string; items: any[] };
  return { out, data, calls };
}

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const run = (data: { items: any[] }) => data.items.find((i) => i.id === "run");

describe("day math", () => {
  it("localDay uses the time zone", () => {
    expect(localDay(T0, "UTC")).toBe("2026-12-18");
    expect(localDay(T0, "Europe/Madrid")).toBe("2026-12-19");
    expect(localDay(T0, "America/Los_Angeles")).toBe("2026-12-18");
    expect(localDay(T0, "Not/AZone")).toBe("2026-12-18"); // falls back to UTC
  });

  it("nextMidnight is the first instant of the user's next day, across DST changes", () => {
    expect(new Date(nextMidnight(T0, "Europe/Madrid")).toISOString()).toBe("2026-12-19T23:00:00.000Z");
    expect(new Date(nextMidnight(T0, "America/Los_Angeles")).toISOString()).toBe("2026-12-19T08:00:00.000Z");
    // 2026-03-29 has 23 hours in Madrid (CET → CEST at 02:00).
    const noon = Date.UTC(2026, 2, 29, 10, 0);
    expect(new Date(nextMidnight(noon, "Europe/Madrid")).toISOString()).toBe("2026-03-29T22:00:00.000Z");
    expect(new Date(nextMidnight(Date.UTC(2026, 2, 28, 12), "Europe/Madrid")).toISOString()).toBe("2026-03-28T23:00:00.000Z");
    expect(new Date(nextMidnight(T0, "UTC")).toISOString()).toBe("2026-12-19T00:00:00.000Z");
  });
});

describe("tracker data", () => {
  it("has the S1 shape, in the definition's item order", async () => {
    const { data, out } = await tracked({ days: 14 });
    expect(out.issues.filter((i) => i.level === "error")).toEqual([]);
    expect(Object.keys(data)).toEqual(["today", "items"]);
    expect(data.today).toBe("2026-12-19");
    expect(data.items.map((i) => i.id)).toEqual(["run", "read"]);
    expect(Object.keys(run(data)).sort()).toEqual(["color", "days", "doneToday", "icon", "id", "name", "note", "streak", "total"]);
    expect(run(data)).toMatchObject({ name: "Run", note: "5 km", icon: "check", color: "#34C759", doneToday: false, streak: 0, total: 0 });
    expect(Object.keys(run(data).days[0]).sort()).toEqual(["date", "done"]);
  });

  it("starts the series on the Monday on or before today − days + 1 and ends today (Madrid, Saturday)", async () => {
    const { data } = await tracked({ days: 14 });
    const series = run(data).days.map((d: any) => d.date);
    // today 2026-12-19; today − 13 = Sunday 2026-12-06 → Monday 2026-11-30
    expect(series[0]).toBe("2026-11-30");
    expect(new Date(`${series[0]}T00:00:00Z`).getUTCDay()).toBe(1);
    expect(series.at(-1)).toBe("2026-12-19");
    expect(series).toHaveLength(20);
    expect(series).toEqual(series.map((_: string, i: number) => addDays("2026-11-30", i)));
  });

  it("uses the user's today (Los Angeles is still on Friday)", async () => {
    const { data } = await tracked({ days: 14, tz: "America/Los_Angeles" });
    const series = run(data).days.map((d: any) => d.date);
    expect(data.today).toBe("2026-12-18");
    expect(series.at(-1)).toBe("2026-12-18");
    expect(series[0]).toBe("2026-11-30"); // today − 13 = Saturday 2026-12-05 → Monday 2026-11-30
    expect(series).toHaveLength(19);
  });

  it("has a length between days and days + 6, defaulting to 168 days", async () => {
    for (let shift = 0; shift < 7; shift++) {
      const { data } = await tracked({ now: T0 + shift * 86_400_000, days: 7 });
      const series = run(data).days;
      expect(series.length).toBeGreaterThanOrEqual(7);
      expect(series.length).toBeLessThanOrEqual(13);
      expect(new Date(`${series[0].date}T00:00:00Z`).getUTCDay()).toBe(1);
    }
    const { data: dflt } = await tracked({});
    expect(run(dflt).days.length).toBeGreaterThanOrEqual(168);
    expect(run(dflt).days.length).toBeLessThanOrEqual(174);
    const { data: max } = await tracked({ days: 371 });
    expect(run(max).days.length).toBeLessThanOrEqual(377);
  });

  it("reads stored check-ins for this user, definition and list (live)", async () => {
    const { calls, data } = await tracked({ rows: [{ item: "run", day: "2026-12-19" }, { item: "read", day: "2026-12-17" }] });
    expect(calls).toEqual([["demo-user", "wd_t", "habits"]]);
    expect(run(data).doneToday).toBe(true);
    expect(data.items[1].doneToday).toBe(false);
  });

  describe("streak and total", () => {
    const rows = (item: string, ...days: string[]) => days.map((day) => ({ item, day }));

    it("counts consecutive days ending today", async () => {
      const { data } = await tracked({ days: 14, rows: rows("run", "2026-12-19", "2026-12-18", "2026-12-17", "2026-12-15") });
      expect(run(data)).toMatchObject({ doneToday: true, streak: 3, total: 4 });
    });

    it("ends yesterday when today isn't done yet", async () => {
      const { data } = await tracked({ days: 14, rows: rows("run", "2026-12-18", "2026-12-17", "2026-12-16", "2026-12-14") });
      expect(run(data)).toMatchObject({ doneToday: false, streak: 3, total: 4 });
    });

    it("is 0 when neither today nor yesterday is done", async () => {
      const { data } = await tracked({ days: 14, rows: rows("run", "2026-12-17", "2026-12-16") });
      expect(run(data).streak).toBe(0);
      expect(run(data).total).toBe(2);
    });

    it("follows all stored check-ins past the window edge, while total counts only the series", async () => {
      const all = Array.from({ length: 40 }, (_, i) => addDays("2026-12-19", -i));
      const { data } = await tracked({ days: 7, rows: rows("run", ...all) });
      const series = run(data).days;
      expect(series).toHaveLength(13); // Monday 2026-12-07 … Saturday 2026-12-19
      expect(run(data).streak).toBe(40);
      expect(run(data).total).toBe(13);
      expect(series.every((d: any) => d.done)).toBe(true);
    });

    it("ignores check-ins of other items and flags only done days in the series", async () => {
      const { data } = await tracked({ days: 14, rows: [...rows("read", "2026-12-19"), ...rows("run", "2026-12-01", "2020-01-01")] });
      expect(run(data).doneToday).toBe(false);
      expect(run(data).total).toBe(1); // 2020 is outside the series
      expect(run(data).days.filter((d: any) => d.done).map((d: any) => d.date)).toEqual(["2026-12-01"]);
    });
  });

  describe("sample mode", () => {
    it("is deterministic, makes about 60% of the days done, and never reads stored check-ins", async () => {
      const a = await tracked({ mode: "sample" });
      const b = await tracked({ mode: "sample" });
      expect(a.calls).toEqual([]);
      expect(a.data).toEqual(b.data);
      const days = a.data.items.flatMap((i) => i.days);
      const ratio = days.filter((d: any) => d.done).length / days.length;
      expect(ratio).toBeGreaterThan(0.5);
      expect(ratio).toBeLessThan(0.7);
      expect(run(a.data).total).toBe(run(a.data).days.filter((d: any) => d.done).length);
      expect(a.data.items.some((i) => i.streak > 0)).toBe(true);
    });

    it("is seeded on (item id, date): moving the clock keeps each date's state, and items differ", async () => {
      const a = await tracked({ mode: "sample", days: 28 });
      const b = await tracked({ mode: "sample", days: 28, now: T0 + 3 * 86_400_000 });
      const stateOf = (data: any, id: string) => new Map(data.items.find((i: any) => i.id === id).days.map((d: any) => [d.date, d.done]));
      const sa = stateOf(a.data, "run");
      const sb = stateOf(b.data, "run");
      const shared = [...sa.keys()].filter((k) => sb.has(k));
      expect(shared.length).toBeGreaterThan(20);
      expect(shared.filter((k) => sa.get(k) !== sb.get(k))).toEqual([]);
      const sr = stateOf(a.data, "read");
      expect([...sa.keys()].filter((k) => sa.get(k) !== sr.get(k)).length).toBeGreaterThan(0);
    });
  });
});

describe("nextRefresh cap", () => {
  const nextRefresh = async (definition: WidgetDefinition, tz: string, now = T0) => {
    const clock = testClock(now);
    const out = await resolverWith(clock).resolve({ definition, version: 1, user: user(tz), data: "sample" });
    expect(out.issues.filter((i) => i.level === "error")).toEqual([]);
    return out.snapshots.systemSmall!.nextRefresh;
  };

  it("caps at the next midnight in the user's time zone when the fallback is later", async () => {
    const day = trackerDefinition({ fallbackIntervalMinutes: 3 * 24 * 60 });
    expect(await nextRefresh(day, "Europe/Madrid")).toBe("2026-12-19T23:00:00.000Z");
    expect(await nextRefresh(day, "America/Los_Angeles")).toBe("2026-12-19T08:00:00.000Z");
  });

  it("keeps the fallback interval when it comes first", async () => {
    expect(await nextRefresh(trackerDefinition({ fallbackIntervalMinutes: 60 }), "Europe/Madrid")).toBe(new Date(T0 + 3_600_000).toISOString());
  });

  it("leaves definitions without a built-in list alone", async () => {
    const bookings = structuredClone(TEMPLATES.find((t) => t.id === "tpl_bookings_today")!);
    bookings.refresh.fallbackIntervalMinutes = 3 * 24 * 60;
    expect(await nextRefresh(bookings, "Europe/Madrid")).toBe(new Date(T0 + 3 * 24 * 3_600_000).toISOString());
  });
});

describe("check.done", () => {
  const rows = [{ item: "run", day: "2026-12-19" }];

  it("is filled from today's state of the list, in widgets and screens", async () => {
    const clock = testClock();
    const resolver = resolverWith(clock, { list: () => rows });
    const definition = trackerDefinition({
      screens: { all: { root: { type: "VStack", children: [{ type: "Text", text: "x", check: { list: "habits", item: "read" } }] } } },
    });
    const out = await resolver.resolve({ definition, version: 1, user: user("Europe/Madrid"), data: "live", screens: {} });
    expect(out.issues.filter((i) => i.level === "error")).toEqual([]);
    const texts = (out.snapshots.systemSmall!.root as any).children.filter((c: any) => c.type === "Text");
    // (Each tap also carries the `variant` key of what it would look like, see offline-undo.test.ts.)
    expect(texts.map((t: any) => t.check)).toMatchObject([
      { list: "habits", item: "run", done: true },
      { list: "habits", item: "read", done: false },
    ]);
    const screen = (out.screens.all!.root as any).children[0];
    expect(screen.check).toMatchObject({ list: "habits", item: "read", done: false });
    const direct = await resolver.resolveScreen({ definition, version: 1, user: user("Europe/Madrid"), data: "live", screen: "all", params: {} });
    expect((direct.snapshot!.root as any).children[0].check.done).toBe(false);
  });

  it("changes the snapshot hash when the state flips", async () => {
    const clock = testClock();
    const definition = trackerDefinition();
    const a = await resolverWith(clock, { list: () => [] }).resolve({ definition, version: 1, user: user("UTC"), data: "live" });
    const b = await resolverWith(clock, { list: () => [{ item: "run", day: "2026-12-18" }] }).resolve({ definition, version: 1, user: user("UTC"), data: "live" });
    expect(a.snapshots.systemSmall!.hash).not.toBe(b.snapshots.systemSmall!.hash);
  });

  it("reports an unknown item as an error at .../check and gives no snapshot", async () => {
    const definition = trackerDefinition();
    (definition.families.systemSmall!.root as any).children[0].check.item = "nope";
    const out = await resolverWith(testClock()).resolve({ definition, version: 1, user: user("UTC"), data: "sample" });
    expect(out.snapshots.systemSmall).toBeUndefined();
    expect(out.issues).toContainEqual(expect.objectContaining({
      level: "error", family: "systemSmall", path: "/families/systemSmall/root/children/0/check", message: expect.stringContaining("nope"),
    }));
  });

  it("reports a list that isn't a built-in list", async () => {
    const definition = trackerDefinition();
    (definition.families.systemSmall!.root as any).children[0].check.list = "other";
    const out = await resolverWith(testClock()).resolve({ definition, version: 1, user: user("UTC"), data: "sample" });
    expect(out.issues).toContainEqual(expect.objectContaining({ level: "error", path: "/families/systemSmall/root/children/0/check" }));
  });

  it("reports check together with open", async () => {
    const definition = trackerDefinition({ screens: { s: { root: { type: "Text", text: "s" } } } });
    (definition.families.systemSmall!.root as any).children[0].open = { screen: "s" };
    const out = await resolverWith(testClock()).resolve({ definition, version: 1, user: user("UTC"), data: "sample" });
    expect(out.issues).toContainEqual(expect.objectContaining({ level: "error", message: expect.stringContaining("both `check` and `open`") }));
  });

  it("wraps a single-value Heatmap binding into an array", async () => {
    const definition = trackerDefinition();
    (definition.families.systemSmall!.root as any).children[1] = { type: "Heatmap", values: "{{ habits.items[0].days[0].done }}" };
    const out = await resolverWith(testClock()).resolve({ definition, version: 1, user: user("UTC"), data: "sample" });
    expect(out.issues.filter((i: ValidationIssue) => i.level === "error")).toEqual([]);
    expect((out.snapshots.systemSmall!.root as any).children[1].values).toHaveLength(1);
  });
});

// --- device route -----------------------------------------------------------------------------------------------

async function trackerHarness() {
  const clock = testClock();
  const h = makeHarness({ clock });
  const { id: _id, ...body } = trackerDefinition();
  const created = await json(await h.req("POST", "/v1/builder/definitions", { body }));
  const published = await publish(h, created.id);
  expect(published.status).toBe(200);
  const device = await pairDevice(h);
  return { h, clock, id: created.id as string, device };
}

const check = (h: Harness, token: string, body: unknown) => h.req("POST", "/v1/device/checks", { token, body });
const snapshot = async (h: Harness, token: string, id: string) => {
  const res = await h.req("GET", `/v1/device/snapshots/${id}?family=systemSmall`, { token });
  expect(res.status).toBe(200);
  return json(res);
};
const checkOf = (snap: any, item: string) => snap.root.children.map((c: any) => c.check).find((c: any) => c?.item === item);

describe("POST /v1/device/checks", () => {
  it("sets today's check-in, answers { done, day } and serves the new state right away", async () => {
    const { h, id, device } = await trackerHarness();
    expect(checkOf(await snapshot(h, device.token, id), "run").done).toBe(false);

    const res = await check(h, device.token, { definitionId: id, list: "habits", item: "run", done: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ done: true, day: "2026-12-19" });
    expect(checkOf(await snapshot(h, device.token, id), "run").done).toBe(true);
    expect(checkOf(await snapshot(h, device.token, id), "read").done).toBe(false);
    expect(h.db.listCheckins("demo-user", id, "habits")).toEqual([{ item: "run", day: "2026-12-19" }]);

    const off = await check(h, device.token, { definitionId: id, list: "habits", item: "run", done: false });
    expect(await off.json()).toEqual({ done: false, day: "2026-12-19" });
    expect(checkOf(await snapshot(h, device.token, id), "run").done).toBe(false);
    expect(h.db.listCheckins("demo-user", id, "habits")).toEqual([]);
  });

  it("is idempotent", async () => {
    const { h, id, device } = await trackerHarness();
    const body = { definitionId: id, list: "habits", item: "run", done: true };
    for (let i = 0; i < 3; i++) expect((await check(h, device.token, body)).status).toBe(200);
    expect(h.db.listCheckins("demo-user", id, "habits")).toHaveLength(1);
    const heat = (await snapshot(h, device.token, id)).root.children.find((c: any) => c.type === "Heatmap");
    expect(heat.values.at(-1)).toBe(true);
    for (let i = 0; i < 2; i++) expect((await check(h, device.token, { ...body, done: false })).status).toBe(200);
    expect(h.db.listCheckins("demo-user", id, "habits")).toHaveLength(0);
  });

  it("a request that changes nothing doesn't re-resolve the widget (no work for repeated taps)", async () => {
    const { h, id, device } = await trackerHarness();
    const body = { definitionId: id, list: "habits", item: "run", done: true };
    await check(h, device.token, body);
    const original = h.db.listCheckins.bind(h.db);
    let reads = 0;
    h.db.listCheckins = ((...a: Parameters<typeof original>) => { reads++; return original(...a); }) as typeof original;
    expect(await (await check(h, device.token, body)).json()).toEqual({ done: true, day: "2026-12-19" });
    expect(await (await check(h, device.token, { ...body, item: "read", done: false })).json()).toEqual({ done: false, day: "2026-12-19" });
    expect(reads).toBe(0);
    h.db.listCheckins = original;
  });

  it("when the widget can't be refreshed after saving, the check-in still counts and the next fetch shows it", async () => {
    const { h, id, device } = await trackerHarness();
    expect(checkOf(await snapshot(h, device.token, id), "run").done).toBe(false);
    const put = h.db.putSnapshot;
    h.db.putSnapshot = (() => { throw new Error("disk full"); }) as typeof put;
    const res = await check(h, device.token, { definitionId: id, list: "habits", item: "run", done: true });
    h.db.putSnapshot = put;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ done: true, day: "2026-12-19" });
    expect(checkOf(await snapshot(h, device.token, id), "run").done).toBe(true);
  });

  it("uses the user's day, which changes at the user's midnight", async () => {
    const { h, clock, id, device } = await trackerHarness();
    await check(h, device.token, { definitionId: id, list: "habits", item: "run", done: true });
    clock.set(T0 + 24 * 3_600_000); // 2026-12-20 00:30 in Madrid
    const next = await check(h, device.token, { definitionId: id, list: "habits", item: "run", done: true });
    expect(await next.json()).toEqual({ done: true, day: "2026-12-20" });
    expect(h.db.listCheckins("demo-user", id, "habits").map((r) => r.day)).toEqual(["2026-12-19", "2026-12-20"]);
    const snap = await snapshot(h, device.token, id);
    expect(snap.nextRefresh).toBe(new Date(T0 + 25 * 3_600_000).toISOString()); // fallback (60 min) comes before midnight
    expect(checkOf(snap, "run").done).toBe(true);
  });

  it("answers 404 for an unknown item or list, an unpublished definition and an unknown definition", async () => {
    const { h, id, device } = await trackerHarness();
    for (const body of [
      { definitionId: id, list: "habits", item: "nope", done: true },
      { definitionId: id, list: "nope", item: "run", done: true },
      { definitionId: "wd_unknown", list: "habits", item: "run", done: true },
    ]) {
      const res = await check(h, device.token, body);
      expect(res.status, JSON.stringify(body)).toBe(404);
      expect(await res.json()).toMatchObject({ error: "not_found" });
    }
    const { id: _i, ...draft } = trackerDefinition();
    const unpublished = await json(await h.req("POST", "/v1/builder/definitions", { body: draft }));
    const res = await check(h, device.token, { definitionId: unpublished.id, list: "habits", item: "run", done: true });
    expect(res.status).toBe(404);
    expect(h.db.listCheckins("demo-user", unpublished.id, "habits")).toEqual([]);
  });

  it("answers 404 when the definition belongs to another user, and writes nothing", async () => {
    const { h, id } = await trackerHarness();
    const other = await pairForOtherUser(h);
    const res = await check(h, other.token, { definitionId: id, list: "habits", item: "run", done: true });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: "not_found" });
    expect(h.db.listCheckins("demo-user", id, "habits")).toEqual([]);
    expect(h.db.listCheckins("other-user", id, "habits")).toEqual([]);
  });

  it("answers 400 invalid_body for malformed bodies, before looking anything up", async () => {
    const { h, id, device } = await trackerHarness();
    const good = { definitionId: id, list: "habits", item: "run", done: true };
    const bad: unknown[] = [
      {}, { ...good, definitionId: 5 }, { ...good, definitionId: undefined }, { ...good, list: "has space" }, { ...good, list: "" },
      { ...good, item: "a/b" }, { ...good, item: "x".repeat(65) }, { ...good, item: 3 }, { ...good, done: "true" }, { ...good, done: undefined },
      { ...good, done: 1 }, [], "text", null,
    ];
    for (const body of bad) {
      const res = await check(h, device.token, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await res.json()).toMatchObject({ error: "invalid_body" });
    }
    const raw = await h.app.request("/v1/device/checks", { method: "POST", headers: { authorization: `Bearer ${device.token}` }, body: "{nope" });
    expect(raw.status).toBe(400);
    expect(await raw.json()).toMatchObject({ error: "invalid_body" });
    expect(h.db.listCheckins("demo-user", id, "habits")).toEqual([]);
  });

  it("answers 401 for a missing or revoked token", async () => {
    const { h, id, device } = await trackerHarness();
    const body = { definitionId: id, list: "habits", item: "run", done: true };
    expect((await h.req("POST", "/v1/device/checks", { body })).status).toBe(401);
    expect((await h.req("DELETE", "/v1/device", { token: device.token })).status).toBe(204);
    const res = await check(h, device.token, body);
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: "revoked" });
  });

  it("logs check.set and schedules pushes for the user's devices that placed the widget", async () => {
    const { h, id } = await trackerHarness();
    const { device } = await placeWidget(h, id, "systemSmall");
    await check(h, device.token, { definitionId: id, list: "habits", item: "run", done: true });
    const log = await events(h);
    const set = log.filter((e) => e.type === "check.set");
    expect(set).toHaveLength(1);
    expect(set[0]).toMatchObject({ deviceId: device.deviceId, definitionId: id, detail: { list: "habits", item: "run", done: true, day: "2026-12-19" } });
    expect(log.filter((e) => e.type === "push.scheduled" && e.deviceId === device.deviceId)).toHaveLength(1);

    // Same state again: nothing changes, so nothing more is logged or scheduled.
    await check(h, device.token, { definitionId: id, list: "habits", item: "run", done: true });
    expect((await events(h)).filter((e) => e.type === "push.scheduled")).toHaveLength(1);
    expect(await countEvents(h, "check.set")).toBe(1);
  });

  it("stores snapshots in request order when POSTs overlap", async () => {
    const { h, id, device } = await trackerHarness();
    const body = { definitionId: id, list: "habits", item: "run" };
    const responses = await Promise.all([
      check(h, device.token, { ...body, done: true }),
      check(h, device.token, { ...body, done: false }),
      check(h, device.token, { ...body, done: true }),
      check(h, device.token, { ...body, done: false }),
    ]);
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect(h.db.listCheckins("demo-user", id, "habits")).toEqual([]);
    expect(checkOf(await snapshot(h, device.token, id), "run").done).toBe(false);
    const stored = h.db.getSnapshot("demo-user", id, "systemSmall")!.snapshot as any;
    expect(checkOf(stored, "run").done).toBe(false);
  });
});

describe("publish", () => {
  it("rejects an unknown check item with an error issue at .../check", async () => {
    const h = makeHarness();
    const definition = trackerDefinition();
    (definition.families.systemSmall!.root as any).children[0].check.item = "nope";
    const { id: _i, ...body } = definition;
    const created = await json(await h.req("POST", "/v1/builder/definitions", { body }));
    const res = await publish(h, created.id);
    expect(res.status).toBe(422);
    expect((await json(res)).issues).toContainEqual(expect.objectContaining({
      level: "error", path: "/families/systemSmall/root/children/0/check",
    }));
  });
});

describe("checkins storage", () => {
  it("lists by (user, definition, list) within a day range, and sets and clears idempotently", async () => {
    const h = makeHarness();
    const at = "2026-12-19T00:00:00.000Z";
    h.db.setCheckin("demo-user", "wd_a", "habits", "run", "2026-12-01", at);
    h.db.setCheckin("demo-user", "wd_a", "habits", "run", "2026-12-01", at);
    h.db.setCheckin("demo-user", "wd_a", "habits", "run", "2026-12-10", at);
    h.db.setCheckin("demo-user", "wd_a", "habits", "read", "2026-12-10", at);
    h.db.setCheckin("demo-user", "wd_a", "other", "run", "2026-12-10", at);
    h.db.setCheckin("demo-user", "wd_b", "habits", "run", "2026-12-10", at);
    expect(h.db.listCheckins("demo-user", "wd_a", "habits")).toEqual([
      { item: "read", day: "2026-12-10" }, { item: "run", day: "2026-12-01" }, { item: "run", day: "2026-12-10" },
    ]);
    expect(h.db.listCheckins("demo-user", "wd_a", "habits", { from: "2026-12-05", to: "2026-12-10" })).toEqual([
      { item: "read", day: "2026-12-10" }, { item: "run", day: "2026-12-10" },
    ]);
    h.db.clearCheckin("demo-user", "wd_a", "habits", "run", "2026-12-10");
    h.db.clearCheckin("demo-user", "wd_a", "habits", "run", "2026-12-10");
    expect(h.db.listCheckins("demo-user", "wd_a", "habits").map((r) => `${r.item}:${r.day}`)).toEqual(["read:2026-12-10", "run:2026-12-01"]);
    expect(h.db.listCheckins("someone-else", "wd_a", "habits")).toEqual([]);
  });
});

/** A second user with a paired device, created straight in the database (the API only has the demo user). */
async function pairForOtherUser(h: Harness) {
  const { createHash, randomBytes } = await import("node:crypto");
  h.db.insertUser({ id: "other-user", name: "Other", locale: "en-US", timeZone: "UTC", defaultHotel: "h_x" });
  const token = randomBytes(16).toString("hex");
  h.db.insertDevice({
    id: "dev_other", userId: "other-user", name: "Other", model: "m", osVersion: "26", appVersion: "1", locale: "en-US", timeZone: "UTC",
    tokenHash: createHash("sha256").update(token).digest("hex"), pairedAt: "2026-12-18T00:00:00.000Z",
  });
  return { token };
}
