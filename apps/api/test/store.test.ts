import { describe, expect, it } from "vitest";
import type { WidgetDefinition } from "@widgfred/schema";
import { DEMO_USER, openDb } from "../src/db.ts";
import { loadConfig } from "../src/config.ts";
import { createResolver, type StoreReader } from "../src/resolver/index.ts";
import { createServices } from "../src/services/index.ts";
import { createSources } from "../src/sources/index.ts";
import type { Clock, User } from "../src/types.ts";
import { countEvents, events, makeHarness, pairDevice, placeWidget, publish, type Harness } from "./helpers.ts";

// 2026-12-18 23:30 UTC = 2026-12-19 00:30 (Saturday) in Madrid.
const T0 = Date.UTC(2026, 11, 18, 23, 30);
const TODAY = "2026-12-19";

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

const user = (timeZone = "Europe/Madrid"): User => ({ ...DEMO_USER, timeZone });
const json = async (res: Response) => (await res.json()) as any;
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const ITEMS: any[] = [
  { id: "water", name: "Glasses", kind: "count", goal: 8, max: 20 },
  { id: "steps", name: "Steps", kind: "count" },
  {
    id: "mood", name: "Mood", kind: "choice",
    options: [{ id: "good", label: "Good", color: "#34C759" }, { id: "bad", label: "Bad", color: "#FF3B30" }],
  },
  { id: "smoke", name: "Days since smoking", kind: "date", date: "2026-12-01" },
  { id: "trip", name: "Trip", kind: "date" },
];

const text = (change: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ type: "Text", text: "x", change: { store: "v", ...change }, ...extra });

function storeDefinition(over: { items?: any[]; days?: number; children?: any[]; screens?: any; fallback?: number; id?: string } = {}): WidgetDefinition {
  return {
    schemaVersion: 1,
    id: over.id ?? "wd_v",
    name: "Values",
    dataSources: [{ id: "v", store: { items: over.items ?? ITEMS, ...(over.days !== undefined && { days: over.days }) } }],
    refresh: { mode: "interval", minIntervalMinutes: 15, fallbackIntervalMinutes: over.fallback ?? 60 },
    families: {
      systemSmall: {
        root: {
          type: "VStack",
          children: over.children ?? [
            text({ item: "water", add: 1 }),
            text({ item: "water", add: -1 }),
            text({ item: "mood", set: "good" }),
            text({ item: "mood", set: null }),
            text({ item: "smoke", today: true }),
            text({ item: "smoke", set: null }),
          ],
        },
      },
    },
    ...(over.screens && { screens: over.screens }),
  } as WidgetDefinition;
}

function resolverWith(clock: Clock, values?: StoreReader) {
  const h = makeHarness();
  const sources = createSources({ webAppUrl: h.config.webAppUrl, serviceToken: h.config.serviceToken, timeoutMs: 1000, fetch: fetch, clock });
  return createResolver({ sources, clock, values });
}

type Row = { item: string; day: string; value: string };
async function resolved(definition: WidgetDefinition, opts: { rows?: Row[]; now?: number; mode?: "sample" | "live"; tz?: string } = {}) {
  const resolver = resolverWith(testClock(opts.now ?? T0), { list: () => opts.rows ?? [] });
  const out = await resolver.resolve({ definition, version: 1, user: user(opts.tz), data: opts.mode ?? "live", screens: {} });
  const data = out.scope.v as { today: string; items: any[]; get: Record<string, any> } | undefined;
  return { out, data: data!, get: (id: string) => data!.get[id] };
}

describe("store data", () => {
  it("has the S3 shape: today, items in order and get by id", async () => {
    const { out, data } = await resolved(storeDefinition(), { rows: [{ item: "water", day: TODAY, value: "3" }] });
    expect(out.issues.filter((i) => i.level === "error")).toEqual([]);
    expect(data.today).toBe(TODAY);
    expect(data.items.map((i) => i.id)).toEqual(["water", "steps", "mood", "smoke", "trip"]);
    expect(Object.keys(data.get)).toEqual(["water", "steps", "mood", "smoke", "trip"]);
    expect(data.get.water).toBe(data.items[0]);
    expect(data.get.water).toMatchObject({ id: "water", name: "Glasses", kind: "count", goal: 8, max: 20, value: 3, done: false, streak: 0, total: 3 });
    expect(data.get.water.days).toHaveLength(35);
    expect(data.get.water.days.at(-1)).toEqual({ date: TODAY, value: 3 });
    expect(data.get.water.days[0].date).toBe(addDays(TODAY, -34));
  });

  it("count: done at the goal, streak counts goal days (up to yesterday while today is below), total sums the history", async () => {
    const rows: Row[] = [
      { item: "water", day: TODAY, value: "3" }, // below the goal
      { item: "water", day: addDays(TODAY, -1), value: "8" },
      { item: "water", day: addDays(TODAY, -2), value: "9" },
      { item: "water", day: addDays(TODAY, -3), value: "7" }, // breaks the streak
      { item: "water", day: addDays(TODAY, -4), value: "8" },
      { item: "steps", day: TODAY, value: "2" }, // no goal: > 0 counts
      { item: "steps", day: addDays(TODAY, -1), value: "1" },
    ];
    const { get } = await resolved(storeDefinition(), { rows });
    expect(get("water")).toMatchObject({ value: 3, done: false, streak: 2, total: 3 + 8 + 9 + 7 + 8 });
    expect(get("steps")).toMatchObject({ value: 2, done: false, streak: 2, total: 3 });

    const reached = await resolved(storeDefinition(), { rows: [{ item: "water", day: TODAY, value: "8" }, ...rows.slice(1)] });
    expect(reached.get("water")).toMatchObject({ done: true, streak: 3 });
  });

  it("count: no rows means 0 and streak 0", async () => {
    const { get } = await resolved(storeDefinition());
    expect(get("water")).toMatchObject({ value: 0, done: false, streak: 0, total: 0 });
  });

  it("choice: today's option, its option object and the colored days", async () => {
    const rows: Row[] = [{ item: "mood", day: TODAY, value: "good" }, { item: "mood", day: addDays(TODAY, -2), value: "bad" }];
    const { get } = await resolved(storeDefinition(), { rows });
    expect(get("mood").value).toBe("good");
    expect(get("mood").option).toEqual({ id: "good", label: "Good", color: "#34C759" });
    expect(get("mood").days.at(-1)).toEqual({ date: TODAY, value: "good", color: "#34C759" });
    expect(get("mood").days.at(-2)).toEqual({ date: addDays(TODAY, -1), value: null });
    expect(get("mood").days.at(-3)).toEqual({ date: addDays(TODAY, -2), value: "bad", color: "#FF3B30" });
    const none = await resolved(storeDefinition());
    expect(none.get("mood")).toMatchObject({ value: null, option: null });
  });

  it("date: stored day, else the authored date, else null; daysSince and daysUntil", async () => {
    const { get } = await resolved(storeDefinition(), { rows: [{ item: "trip", day: "", value: addDays(TODAY, 5) }] });
    expect(get("smoke")).toMatchObject({ value: "2026-12-01", daysSince: 18 });
    expect(get("smoke")).not.toHaveProperty("daysUntil");
    expect(get("trip")).toMatchObject({ value: "2026-12-24", daysUntil: 5 });
    expect(get("trip")).not.toHaveProperty("daysSince");
    const empty = await resolved(storeDefinition());
    expect(empty.get("trip").value).toBeNull();
    expect(empty.get("trip")).not.toHaveProperty("daysSince");
    expect(empty.get("trip")).not.toHaveProperty("daysUntil");
    const same = await resolved(storeDefinition(), { rows: [{ item: "trip", day: "", value: TODAY }] });
    expect(same.get("trip")).toMatchObject({ daysSince: 0, daysUntil: 0 });
  });

  it("uses the user's today and the `days` length", async () => {
    const la = await resolved(storeDefinition({ days: 7 }), { tz: "America/Los_Angeles" });
    expect(la.data.today).toBe("2026-12-18");
    expect(la.get("water").days).toHaveLength(7);
  });

  describe("after a republish, stored values are read through the current item", () => {
    it("ignores values that don't fit the kind, clamps counts to max, and drops removed options and items", async () => {
      const rows: Row[] = [
        { item: "water", day: TODAY, value: "25" }, // max is 20
        { item: "steps", day: TODAY, value: "abc" },
        { item: "steps", day: addDays(TODAY, -1), value: "-2" },
        { item: "steps", day: addDays(TODAY, -2), value: "1.5" },
        { item: "mood", day: TODAY, value: "great" }, // no longer an option
        { item: "mood", day: addDays(TODAY, -1), value: "7" }, // was a count
        { item: "smoke", day: "", value: "yesterday" },
        { item: "trip", day: "", value: "2026-02-30" },
        { item: "gone", day: TODAY, value: "4" }, // item removed
      ];
      const { get, data } = await resolved(storeDefinition(), { rows });
      expect(get("water")).toMatchObject({ value: 20, total: 20 });
      expect(get("steps")).toMatchObject({ value: 0, total: 0, streak: 0 });
      expect(get("mood")).toMatchObject({ value: null, option: null });
      expect(get("mood").days.every((d: any) => d.value === null)).toBe(true);
      expect(get("smoke").value).toBe("2026-12-01"); // falls back to the authored date
      expect(get("trip").value).toBeNull();
      expect(data.items.map((i) => i.id)).not.toContain("gone");
    });
  });

  describe("sample mode", () => {
    it("is deterministic, ignores stored rows and gives values for every kind", async () => {
      const rows: Row[] = [{ item: "water", day: TODAY, value: "7" }];
      const a = await resolved(storeDefinition(), { mode: "sample", rows });
      const b = await resolved(storeDefinition(), { mode: "sample" });
      expect(a.data).toEqual(b.data);
      expect(a.get("water").days.some((d: any) => d.value > 0)).toBe(true);
      expect(a.get("mood").days.some((d: any) => d.value !== null)).toBe(true);
      expect(a.get("smoke").value).not.toBeNull();
      expect(a.get("water").value).toBeLessThanOrEqual(20);
    });
  });
});

describe("nextRefresh", () => {
  it("a store-only definition's snapshot expires at the user's next midnight", async () => {
    const definition = storeDefinition({ fallback: 3 * 24 * 60 });
    const live = await resolved(definition, { tz: "Europe/Madrid" });
    expect(live.out.snapshots.systemSmall!.nextRefresh).toBe("2026-12-19T23:00:00.000Z");
    const la = await resolved(definition, { tz: "America/Los_Angeles" });
    expect(la.out.snapshots.systemSmall!.nextRefresh).toBe("2026-12-19T08:00:00.000Z");
  });
});

describe("change", () => {
  const changes = (out: Awaited<ReturnType<typeof resolved>>["out"]) =>
    // (Each tap that would change the value also carries a `variant` key, see offline-undo.test.ts.)
    (out.snapshots.systemSmall!.root as any).children.map(({ change: { variant: _variant, ...change } }: any) => change);

  it("is filled with op, value, kind, itemName, goal, optionLabel and label", async () => {
    const rows: Row[] = [
      { item: "water", day: TODAY, value: "3" },
      { item: "mood", day: TODAY, value: "bad" },
      { item: "smoke", day: "", value: "2026-12-10" },
    ];
    const { out } = await resolved(storeDefinition(), { rows });
    expect(out.issues.filter((i) => i.level === "error")).toEqual([]);
    expect(changes(out)).toEqual([
      { store: "v", item: "water", add: 1, op: "add", value: 3, kind: "count", itemName: "Glasses", goal: 8, label: "Add 1 to Glasses, 3 of 8" },
      { store: "v", item: "water", add: -1, op: "add", value: 3, kind: "count", itemName: "Glasses", goal: 8, label: "Remove 1 from Glasses, 3 of 8" },
      { store: "v", item: "mood", set: "good", op: "set", value: "bad", kind: "choice", itemName: "Mood", optionLabel: "Good", label: "Log Good for Mood" },
      { store: "v", item: "mood", set: null, op: "clear", value: "bad", kind: "choice", itemName: "Mood", label: "Clear Mood" },
      { store: "v", item: "smoke", today: true, op: "today", value: "2026-12-10", kind: "date", itemName: "Days since smoking", label: "Reset Days since smoking" },
      { store: "v", item: "smoke", set: null, op: "clear", value: "2026-12-10", kind: "date", itemName: "Days since smoking", label: "Clear Days since smoking" },
    ]);
  });

  it("words a goal-less add and an add of more than 1", async () => {
    const definition = storeDefinition({ children: [text({ item: "steps", add: 2 }), text({ item: "steps", add: -5 })] });
    const { out } = await resolved(definition, { rows: [{ item: "steps", day: TODAY, value: "3" }] });
    expect(changes(out).map((c: any) => c.label)).toEqual(["Add 2 to Steps, 3", "Remove 5 from Steps, 3"]);
    expect(changes(out)[0]).not.toHaveProperty("goal");
  });

  it("fills bound items, in widgets and screens", async () => {
    const definition = storeDefinition({
      children: [{ type: "VStack", repeat: { items: "{{ v.items }}" }, children: [text({ item: "{{ item.id }}", add: 1 }, { hidden: "{{ item.kind != 'count' }}" })] }],
      screens: { s: { root: text({ item: "{{ params.id }}", add: 1 }) } },
    });
    const withParams = await resolverWith(testClock(), { list: () => [{ item: "steps", day: TODAY, value: "4" }] })
      .resolve({ definition, version: 1, user: user(), data: "live", screens: { params: { s: { id: "steps" } } } });
    expect(withParams.issues.filter((i) => i.level === "error")).toEqual([]);
    const kids = ((withParams.snapshots.systemSmall!.root as any).children[0].children) as any[];
    expect(kids.filter((k) => !k.hidden).map((k) => k.change.item)).toEqual(["water", "steps"]);
    expect(kids.filter((k) => k.hidden).every((k) => k.change === undefined)).toBe(true);
    expect((withParams.screens.s!.root as any).change).toMatchObject({ item: "steps", op: "add", value: 4, label: "Add 1 to Steps, 4" });
  });

  it("reports a bound item the store doesn't have as an issue at .../change, and gives no snapshot", async () => {
    const definition = storeDefinition({ children: [text({ item: "{{ 'nope' }}", add: 1 })] });
    const { out } = await resolved(definition);
    expect(out.snapshots.systemSmall).toBeUndefined();
    expect(out.issues).toContainEqual(expect.objectContaining({
      level: "error", family: "systemSmall", path: "/families/systemSmall/root/children/0/change", message: expect.stringContaining("nope"),
    }));
  });

  it("reports a bound item whose kind doesn't fit the operation, at .../change", async () => {
    const wrong = [
      text({ item: "{{ 'smoke' }}", add: 1 }), // add on a date
      text({ item: "{{ 'water' }}", today: true }), // today on a count
      text({ item: "{{ 'water' }}", set: null }), // clear a count
      text({ item: "{{ 'water' }}", set: "good" }), // option on a count
      text({ item: "{{ 'mood' }}", set: "nope" }), // unknown option
    ];
    for (const [i, child] of wrong.entries()) {
      const { out } = await resolved(storeDefinition({ children: [child] }));
      expect(out.snapshots.systemSmall, `case ${i}`).toBeUndefined();
      expect(out.issues, `case ${i}`).toContainEqual(expect.objectContaining({
        level: "error", path: "/families/systemSmall/root/children/0/change",
      }));
    }
  });

  it("reports change together with open or check, and a store that isn't a store source", async () => {
    const withOpen = storeDefinition({
      children: [text({ item: "water", add: 1 }, { open: { screen: "s" } })],
      screens: { s: { root: { type: "Text", text: "s" } } },
    });
    expect((await resolved(withOpen)).out.issues).toContainEqual(expect.objectContaining({ level: "error", message: expect.stringContaining("both `change` and `open`") }));
    const other = storeDefinition({ children: [{ type: "Text", text: "x", change: { store: "nope", item: "water", add: 1 } }] });
    expect((await resolved(other)).out.issues).toContainEqual(expect.objectContaining({ level: "error", message: expect.stringContaining("built-in values") }));
  });
});

// ---------------------------------------------------------------- HTTP

async function storeHarness(opts: { definition?: WidgetDefinition } = {}) {
  const clock = testClock();
  const h = makeHarness({ clock });
  const { id: _id, ...body } = opts.definition ?? storeDefinition();
  const created = await json(await h.req("POST", "/v1/builder/definitions", { body }));
  const pub = await publish(h, created.id);
  expect(pub.status).toBe(200);
  const { device } = await placeWidget(h, created.id);
  return { h, clock, id: created.id as string, device };
}

const post = (h: Harness, token: string, body: unknown) => h.req("POST", "/v1/device/values", { token, body });
const snapshot = async (h: Harness, token: string, id: string) => {
  const res = await h.req("GET", `/v1/device/snapshots/${id}?family=systemSmall`, { token });
  expect(res.status).toBe(200);
  return json(res);
};
const changeOf = (snap: any, i: number) => snap.root.children[i].change;

describe("POST /v1/device/values", () => {
  it("add: answers { value, day } and the next snapshot shows it", async () => {
    const { h, id, device } = await storeHarness();
    const res = await post(h, device.token, { definitionId: id, store: "v", item: "water", add: 2 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ value: 2, day: TODAY });
    expect(changeOf(await snapshot(h, device.token, id), 0).value).toBe(2);
    expect(await json(await post(h, device.token, { definitionId: id, store: "v", item: "water", add: -1 }))).toEqual({ value: 1, day: TODAY });
    expect(h.db.listStoreValues("demo-user", id, "v")).toEqual([{ item: "water", day: TODAY, value: "1" }]);
  });

  it("clamps counts to 0…max and treats a clamped add as a no-op (no event, no refresh)", async () => {
    const { h, id, device } = await storeHarness();
    const add = (n: number) => post(h, device.token, { definitionId: id, store: "v", item: "water", add: n });
    expect(await json(await add(-1))).toEqual({ value: 0, day: TODAY });
    expect(await countEvents(h, "value.set")).toBe(0);
    expect(await json(await add(19))).toEqual({ value: 19, day: TODAY });
    expect(await json(await add(5))).toEqual({ value: 20, day: TODAY });
    expect(await countEvents(h, "value.set")).toBe(2);
    const resolved = (await events(h)).filter((e) => e.type === "snapshot.resolved").length;
    expect(await json(await add(1))).toEqual({ value: 20, day: TODAY });
    expect(await countEvents(h, "value.set")).toBe(2);
    expect((await events(h)).filter((e) => e.type === "snapshot.resolved").length).toBe(resolved);
    expect(await json(await add(-20))).toEqual({ value: 0, day: TODAY });
    expect(h.db.listStoreValues("demo-user", id, "v")).toEqual([]);
  });

  it("set and clear a choice; setting the current option is a no-op", async () => {
    const { h, id, device } = await storeHarness();
    const body = { definitionId: id, store: "v", item: "mood" };
    expect(await json(await post(h, device.token, { ...body, set: "good" }))).toEqual({ value: "good", day: TODAY });
    expect(changeOf(await snapshot(h, device.token, id), 3).value).toBe("good");
    expect(await countEvents(h, "value.set")).toBe(1);
    await post(h, device.token, { ...body, set: "good" });
    expect(await countEvents(h, "value.set")).toBe(1);
    expect(await json(await post(h, device.token, { ...body, set: "bad" }))).toEqual({ value: "bad", day: TODAY });
    // The literal "set": null is the clear.
    const raw = await h.app.request("/v1/device/values", {
      method: "POST", headers: { authorization: `Bearer ${device.token}`, "content-type": "application/json" },
      body: `{"definitionId":"${id}","store":"v","item":"mood","set":null}`,
    });
    expect(raw.status).toBe(200);
    expect(await raw.json()).toEqual({ value: null, day: TODAY });
    expect(h.db.listStoreValues("demo-user", id, "v")).toEqual([]);
    expect(await countEvents(h, "value.set")).toBe(3);
    // Clearing with nothing stored is a no-op.
    await post(h, device.token, { ...body, set: null });
    expect(await countEvents(h, "value.set")).toBe(3);
  });

  it("date: today sets the user's day (stored under day \"\"), clear deletes the row and falls back to the authored date", async () => {
    const { h, id, device } = await storeHarness();
    const body = { definitionId: id, store: "v", item: "smoke" };
    expect(await json(await post(h, device.token, { ...body, today: true }))).toEqual({ value: TODAY, day: "" });
    expect(h.db.listStoreValues("demo-user", id, "v")).toEqual([{ item: "smoke", day: "", value: TODAY }]);
    expect(changeOf(await snapshot(h, device.token, id), 4).value).toBe(TODAY);
    await post(h, device.token, { ...body, today: true });
    expect(await countEvents(h, "value.set")).toBe(1);
    expect(await json(await post(h, device.token, { ...body, set: null }))).toEqual({ value: "2026-12-01", day: "" });
    expect(h.db.listStoreValues("demo-user", id, "v")).toEqual([]);
    expect(changeOf(await snapshot(h, device.token, id), 4).value).toBe("2026-12-01");
    // No stored row: nothing to clear.
    await post(h, device.token, { ...body, set: null });
    expect(await countEvents(h, "value.set")).toBe(2);
    // An item without an authored date clears to null.
    await post(h, device.token, { ...body, item: "trip", today: true });
    expect(await json(await post(h, device.token, { ...body, item: "trip", set: null }))).toEqual({ value: null, day: "" });
  });

  it("uses the user's day, which changes at the user's midnight", async () => {
    const { h, clock, id, device } = await storeHarness();
    await post(h, device.token, { definitionId: id, store: "v", item: "water", add: 3 });
    clock.set(T0 + 24 * 3_600_000);
    expect(await json(await post(h, device.token, { definitionId: id, store: "v", item: "water", add: 1 }))).toEqual({ value: 1, day: "2026-12-20" });
    expect(h.db.listStoreValues("demo-user", id, "v").map((r) => `${r.day}:${r.value}`)).toEqual([`${TODAY}:3`, "2026-12-20:1"]);
  });

  it("logs value.set with the detail and schedules pushes for devices that placed the widget; a no-op does neither", async () => {
    const { h, id, device } = await storeHarness();
    await post(h, device.token, { definitionId: id, store: "v", item: "mood", set: "good" });
    const set = (await events(h)).filter((e) => e.type === "value.set");
    expect(set).toHaveLength(1);
    expect(set[0]).toMatchObject({
      deviceId: device.deviceId, definitionId: id, detail: { store: "v", item: "mood", kind: "choice", value: "good", day: TODAY },
    });
    expect((await events(h)).filter((e) => e.type === "push.scheduled")).toHaveLength(1);
    await post(h, device.token, { definitionId: id, store: "v", item: "mood", set: "good" });
    expect((await events(h)).filter((e) => e.type === "push.scheduled")).toHaveLength(1);
  });

  describe("body", () => {
    const bad = async (body: unknown, code = "invalid_body", status = 400) => {
      const { h, id, device } = await storeHarness();
      const full = typeof body === "function" ? (body as (id: string) => unknown)(id) : body;
      const res = await post(h, device.token, full);
      expect({ status: res.status, error: (await json(res)).error }).toEqual({ status, error: code });
      expect(h.db.listStoreValues("demo-user", id, "v")).toEqual([]);
    };
    const base = (id: string) => ({ definitionId: id, store: "v", item: "water" });

    it("answers 400 invalid_body without exactly one operation (a missing set is not a clear)", async () => {
      await bad((id: string) => base(id));
      await bad((id: string) => ({ ...base(id), add: 1, set: "good" }));
      await bad((id: string) => ({ ...base(id), add: 1, today: true }));
      await bad((id: string) => ({ ...base(id), item: "mood", set: null, today: true }));
      await bad((id: string) => ({ ...base(id), item: "mood", set: undefined }));
    });

    it("answers 400 invalid_body for a bad add, today, set, ids and requestId", async () => {
      await bad((id: string) => ({ ...base(id), add: 0 }));
      await bad((id: string) => ({ ...base(id), add: 1.5 }));
      await bad((id: string) => ({ ...base(id), add: "1" }));
      await bad((id: string) => ({ ...base(id), add: null }));
      await bad((id: string) => ({ ...base(id), add: 1e300 }));
      await bad((id: string) => ({ ...base(id), item: "smoke", today: false }));
      await bad((id: string) => ({ ...base(id), item: "mood", set: 3 }));
      await bad((id: string) => ({ ...base(id), item: "mood", set: "has space" }));
      await bad((id: string) => ({ ...base(id), add: 1, store: "bad store" }));
      await bad((id: string) => ({ ...base(id), add: 1, item: "" }));
      await bad((id: string) => ({ ...base(id), add: 1, item: 5 }));
      await bad({ store: "v", item: "water", add: 1 });
      await bad((id: string) => ({ ...base(id), add: 1, requestId: "" }));
      await bad((id: string) => ({ ...base(id), add: 1, requestId: "a".repeat(65) }));
      await bad((id: string) => ({ ...base(id), add: 1, requestId: "bad id" }));
      await bad((id: string) => ({ ...base(id), add: 1, requestId: 7 }));
      await bad([1, 2]);
      await bad("x");
    });

    it("answers 400 invalid_change when the operation doesn't fit the kind or the option doesn't exist", async () => {
      await bad((id: string) => ({ ...base(id), item: "smoke", add: 1 }), "invalid_change");
      await bad((id: string) => ({ ...base(id), item: "mood", add: 1 }), "invalid_change");
      await bad((id: string) => ({ ...base(id), today: true }), "invalid_change");
      await bad((id: string) => ({ ...base(id), item: "mood", today: true }), "invalid_change");
      await bad((id: string) => ({ ...base(id), set: null }), "invalid_change");
      await bad((id: string) => ({ ...base(id), set: "good" }), "invalid_change");
      await bad((id: string) => ({ ...base(id), item: "smoke", set: "good" }), "invalid_change");
      await bad((id: string) => ({ ...base(id), item: "mood", set: "great" }), "invalid_change");
    });

    it("answers 404 for an unknown store or item, an unpublished definition and an unknown definition", async () => {
      await bad((id: string) => ({ ...base(id), store: "nope", add: 1 }), "not_found", 404);
      await bad((id: string) => ({ ...base(id), item: "nope", add: 1 }), "not_found", 404);
      await bad({ definitionId: "wd_unknown", store: "v", item: "water", add: 1 }, "not_found", 404);
      const { h, device } = await storeHarness();
      const { id: _i, ...body } = storeDefinition({ id: "wd_draft" });
      const draft = await json(await h.req("POST", "/v1/builder/definitions", { body }));
      const res = await post(h, device.token, { definitionId: draft.id, store: "v", item: "water", add: 1 });
      expect(res.status).toBe(404);
    });

    it("answers 404 for another user's definition and writes nothing", async () => {
      const { h, id, device } = await storeHarness();
      h.db.insertUser({ ...DEMO_USER, id: "other", name: "Other" });
      const otherDef = storeDefinition({ id: "wd_other" });
      h.db.insertDefinition("other", otherDef, "2026-12-19T00:00:00.000Z");
      h.db.insertVersion("wd_other", 1, otherDef, "2026-12-19T00:00:00.000Z");
      const res = await post(h, device.token, { definitionId: "wd_other", store: "v", item: "water", add: 1 });
      expect(res.status).toBe(404);
      expect(h.db.listStoreValues("other", "wd_other", "v")).toEqual([]);
      expect(h.db.listStoreValues("demo-user", id, "v")).toEqual([]);
    });

    it("answers 401 without a valid token", async () => {
      const { h, id } = await storeHarness();
      expect((await h.req("POST", "/v1/device/values", { body: { definitionId: id, store: "v", item: "water", add: 1 } })).status).toBe(401);
    });
  });

  describe("requestId", () => {
    const body = (id: string, over: Record<string, unknown> = {}) => ({ definitionId: id, store: "v", item: "water", add: 1, requestId: "tap-1", ...over });

    it("makes a retried add a no-op that answers the current value", async () => {
      const { h, id, device } = await storeHarness();
      expect(await json(await post(h, device.token, body(id)))).toEqual({ value: 1, day: TODAY });
      expect(await json(await post(h, device.token, body(id)))).toEqual({ value: 1, day: TODAY });
      expect(h.db.listStoreValues("demo-user", id, "v")).toEqual([{ item: "water", day: TODAY, value: "1" }]);
      expect(await countEvents(h, "value.set")).toBe(1);
      expect(await json(await post(h, device.token, body(id, { requestId: "tap-2" })))).toEqual({ value: 2, day: TODAY });
    });

    it("answers the value of the item recorded with the id, whatever the new body says", async () => {
      const { h, id, device } = await storeHarness();
      await post(h, device.token, body(id));
      await post(h, device.token, { definitionId: id, store: "v", item: "mood", set: "bad" });
      const reused = await post(h, device.token, { definitionId: id, store: "v", item: "mood", set: "good", requestId: "tap-1" });
      expect(await json(reused)).toEqual({ value: 1, day: TODAY }); // water's value, not mood's
      expect(h.db.listStoreValues("demo-user", id, "v").find((r) => r.item === "mood")!.value).toBe("bad");
    });

    it("answers the recorded item's value even when the new body's operation doesn't fit or names an unknown item", async () => {
      const { h, id, device } = await storeHarness();
      await post(h, device.token, body(id));
      const misfit = await post(h, device.token, { definitionId: id, store: "v", item: "mood", add: 1, requestId: "tap-1" });
      expect(misfit.status).toBe(200);
      expect(await json(misfit)).toEqual({ value: 1, day: TODAY });
      const unknown = await post(h, device.token, { definitionId: id, store: "v", item: "gone", add: 1, requestId: "tap-1" });
      expect(unknown.status).toBe(200);
      expect(await json(unknown)).toEqual({ value: 1, day: TODAY });
    });

    it("is recorded for no-ops too, is scoped per user and definition, and expires after 24 h", async () => {
      const { h, clock, id, device } = await storeHarness();
      await post(h, device.token, body(id, { add: -1 })); // clamped: a no-op that still records the id
      expect(await json(await post(h, device.token, body(id, { add: 5 })))).toEqual({ value: 0, day: TODAY });
      expect(h.db.getRequest("demo-user", id, "tap-1", new Date(clock.now()).toISOString())).toMatchObject({ kind: "value", store: "v", item: "water" });
      expect(h.db.getRequest("other", id, "tap-1", new Date(clock.now()).toISOString())).toBeUndefined();
      expect(h.db.getRequest("demo-user", "wd_x", "tap-1", new Date(clock.now()).toISOString())).toBeUndefined();

      clock.set(clock.now() + 25 * 3_600_000);
      expect(await json(await post(h, device.token, body(id, { add: 5 })))).toEqual({ value: 5, day: "2026-12-20" });
      expect(h.db.countStoreRequests("demo-user", id)).toBe(1); // the expired one was pruned on write
    });
  });
});

describe("shared queue", () => {
  it("runs a check and a value change on one definition one after the other (snapshot refreshes never overlap)", async () => {
    const clock = testClock();
    const db = openDb(":memory:");
    const services = createServices({ config: { ...loadConfig({}), dbPath: ":memory:" }, db, clock, fetch });
    const definition = storeDefinition({ id: "wd_q" });
    (definition.dataSources as any[]).push({ id: "habits", tracker: { items: [{ id: "run", name: "Run" }] } });
    db.insertDefinition(DEMO_USER.id, definition, "2026-12-19T00:00:00.000Z");
    db.insertVersion("wd_q", 1, definition, "2026-12-19T00:00:00.000Z");
    db.insertDevice({
      id: "dev", userId: DEMO_USER.id, name: "d", model: "m", osVersion: "1", appVersion: "1", locale: "en-US", timeZone: "UTC",
      tokenHash: "h", pairedAt: "2026-12-19T00:00:00.000Z",
    });
    const device = db.getActiveDevice("dev")!;

    let running = 0;
    let maxRunning = 0;
    let started = 0;
    const real = services.snapshots.refresh;
    services.snapshots.refresh = async (...args) => {
      started++;
      running++;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((r) => setTimeout(r, 20));
      try {
        return await real(...args);
      } finally {
        running--;
      }
    };
    await Promise.all([
      services.checks.set(device, { definitionId: "wd_q", list: "habits", item: "run", done: true }),
      services.values.set(device, { definitionId: "wd_q", store: "v", item: "water", add: 1 }),
      services.checks.set(device, { definitionId: "wd_q", list: "habits", item: "run", done: false }),
      services.values.set(device, { definitionId: "wd_q", store: "v", item: "water", add: 1 }),
    ]);
    expect(started).toBe(4);
    expect(maxRunning).toBe(1);
    db.close();
  });
});

describe("publish", () => {
  const publishDraft = async (definition: WidgetDefinition) => {
    const h = makeHarness({ clock: testClock() });
    const { id: _id, ...body } = definition;
    const created = await json(await h.req("POST", "/v1/builder/definitions", { body }));
    return publish(h, created.id);
  };

  it("rejects an unknown store, an unknown literal item and an operation that doesn't fit the kind", async () => {
    const cases: [any, string][] = [
      [{ store: "nope", item: "water", add: 1 }, "built-in values"],
      [{ store: "v", item: "nope", add: 1 }, "nope"],
      [{ store: "v", item: "smoke", add: 1 }, "can't add"],
      [{ store: "v", item: "mood", set: "great" }, "great"],
    ];
    for (const [change, message] of cases) {
      const res = await publishDraft(storeDefinition({ children: [{ type: "Text", text: "x", change }] }));
      expect(res.status, message).toBe(422);
      const issues = (await json(res)).issues as any[];
      expect(issues).toContainEqual(expect.objectContaining({
        level: "error", path: "/families/systemSmall/root/children/0/change", message: expect.stringContaining(message),
      }));
      // reported once, even when the resolver reports it as well
      expect(issues.filter((i) => i.path === "/families/systemSmall/root/children/0/change" && i.message.includes(message))).toHaveLength(1);
    }
  });

  it("publishes a valid definition", async () => {
    expect((await publishDraft(storeDefinition())).status).toBe(200);
  });
});

describe("deleteDefinition", () => {
  it("removes the definition's value rows and request ids, and only those", async () => {
    const h = makeHarness({ clock: testClock() });
    const at = "2026-12-19T00:00:00.000Z";
    for (const def of ["wd_a", "wd_b"]) {
      h.db.putStoreValue("demo-user", def, "v", "water", TODAY, "3", at);
      h.db.putRequest("demo-user", def, "r1", { kind: "value", store: "v", item: "water" }, at);
    }
    h.db.deleteDefinition("wd_a");
    expect(h.db.listStoreValues("demo-user", "wd_a", "v")).toEqual([]);
    expect(h.db.countStoreRequests("demo-user", "wd_a")).toBe(0);
    expect(h.db.listStoreValues("demo-user", "wd_b", "v")).toHaveLength(1);
    expect(h.db.countStoreRequests("demo-user", "wd_b")).toBe(1);
  });
});

describe("app hub", () => {
  it("activity: value.set with the allow-listed detail (day, null when cleared, names from the definition)", async () => {
    const { h, clock, id, device } = await storeHarness();
    const body = { definitionId: id, store: "v" };
    await post(h, device.token, { ...body, item: "water", add: 3 });
    await post(h, device.token, { ...body, item: "mood", set: "good" });
    await post(h, device.token, { ...body, item: "mood", set: null });
    await post(h, device.token, { ...body, item: "smoke", today: true });
    clock.set(T0 + 24 * 3_600_000);
    await post(h, device.token, { ...body, item: "water", add: 1 });
    const res = await h.req("GET", `/v1/device/apps/${id}/activity`, { token: device.token });
    const rows = ((await json(res)) as any[]).filter((r) => r.type === "value.set");
    expect(rows.map((r) => r.detail)).toEqual([
      // `today`: whether `day` is the user's today when the list is read (absent for date items, whose day is "").
      { store: "v", item: "water", itemName: "Glasses", kind: "count", value: 1, day: "2026-12-20", today: true },
      { store: "v", item: "smoke", itemName: "Days since smoking", kind: "date", value: TODAY, day: "" },
      { store: "v", item: "mood", itemName: "Mood", kind: "choice", value: null, day: TODAY, today: false },
      { store: "v", item: "mood", itemName: "Mood", kind: "choice", value: "good", optionLabel: "Good", day: TODAY, today: false },
      { store: "v", item: "water", itemName: "Glasses", kind: "count", value: 3, day: TODAY, today: false },
    ]);
    expect(rows[0]).toMatchObject({ type: "value.set", thisDevice: true });
  });

  it("activity: itemName and optionLabel are left out when the item or option no longer exists", async () => {
    const { h, id, device } = await storeHarness();
    await post(h, device.token, { definitionId: id, store: "v", item: "mood", set: "good" });
    const edited = storeDefinition({ items: ITEMS.filter((i) => i.id !== "mood"), children: [text({ item: "water", add: 1 })] });
    h.db.updateDraft(id, { ...edited, id }, "2026-12-19T00:00:00.000Z");
    expect((await publish(h, id)).status).toBe(200);
    const rows = ((await json(await h.req("GET", `/v1/device/apps/${id}/activity`, { token: device.token }))) as any[]).filter((r) => r.type === "value.set");
    expect(rows[0].detail).toEqual({ store: "v", item: "mood", kind: "choice", value: "good", day: TODAY, today: true });
  });

  it("info: permission { kind: values } and data.stores ignore removed items and values that don't fit", async () => {
    const { h, id, device } = await storeHarness();
    await post(h, device.token, { definitionId: id, store: "v", item: "water", add: 3 });
    h.db.putStoreValue("demo-user", id, "v", "water", addDays(TODAY, -2), "2", "2026-12-19T00:00:00.000Z");
    h.db.putStoreValue("demo-user", id, "v", "gone", addDays(TODAY, -9), "2", "2026-12-19T00:00:00.000Z");
    h.db.putStoreValue("demo-user", id, "v", "steps", addDays(TODAY, -8), "oops", "2026-12-19T00:00:00.000Z");
    await post(h, device.token, { definitionId: id, store: "v", item: "smoke", today: true });
    const info = await json(await h.req("GET", `/v1/device/apps/${id}`, { token: device.token }));
    expect(info.permissions).toContainEqual({ kind: "values" });
    expect(info.permissions.at(-1)).toEqual({ kind: "push" });
    expect(info.data.stores).toEqual([{ id: "v", items: 5, entries: 3, since: addDays(TODAY, -2) }]);
  });

  it("info: no values permission and no stores for an app without a store", async () => {
    const h = makeHarness();
    const def = await json(await h.req("POST", "/v1/builder/definitions", { body: { templateId: "tpl_habit_tracker" } }));
    expect((await publish(h, def.id)).status).toBe(200);
    const device = await pairDevice(h);
    const info = await json(await h.req("GET", `/v1/device/apps/${def.id}`, { token: device.token }));
    expect(info.permissions).not.toContainEqual({ kind: "values" });
    expect(info.data).toEqual({ lists: expect.any(Array) });
  });
});
