import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { SnapshotSchema, VARIANT_LIMITS, type WidgetDefinition } from "@widgfred/schema";
import { DEMO_USER, openDb } from "../src/db.ts";
import { loadConfig } from "../src/config.ts";
import { createServices } from "../src/services/index.ts";
import { MARKER_LIMIT } from "../src/services/undo.ts";
import type { Clock } from "../src/types.ts";
import { events, makeHarness, pairDevice, publish, type Harness } from "./helpers.ts";

// 2026-12-18 23:30 UTC = 2026-12-19 00:30 (Saturday) in Madrid.
const T0 = Date.UTC(2026, 11, 18, 23, 30);
const TODAY = "2026-12-19";
const YESTERDAY = "2026-12-18";
const MIN = 60_000;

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

const json = async (res: Response) => (await res.json()) as any;
const keyOf = (action: string) => createHash("sha256").update(action).digest("hex").slice(0, 12);
const walk = (node: any, visit: (n: any) => void): void => {
  visit(node);
  for (const child of node.children ?? []) walk(child, visit);
};
const actionsOf = (root: any): any[] => {
  const out: any[] = [];
  walk(root, (n) => {
    if (n.change) out.push(n.change);
    if (n.check) out.push(n.check);
  });
  return out;
};

const ITEMS: any[] = [
  { id: "water", name: "Glasses", kind: "count", goal: 8, max: 20 },
  { id: "steps", name: "Steps", kind: "count" },
  { id: "mood", name: "Mood", kind: "choice", options: [{ id: "good", label: "Good" }, { id: "bad", label: "Bad" }] },
  { id: "smoke", name: "Days since smoking", kind: "date", date: "2026-12-01" },
  { id: "trip", name: "Trip", kind: "date" },
];
const text = (change: Record<string, unknown>) => ({ type: "Text", text: "x", change: { store: "v", ...change } });
const storeDefinition = (children?: any[]): WidgetDefinition => ({
  schemaVersion: 1,
  id: "wd_v",
  name: "Values",
  dataSources: [{ id: "v", store: { items: ITEMS } }, { id: "habits", tracker: { items: [{ id: "run", name: "Run" }, { id: "read", name: "Read" }] } }],
  refresh: { mode: "interval", minIntervalMinutes: 15, fallbackIntervalMinutes: 60 },
  families: {
    systemSmall: {
      root: {
        type: "VStack",
        children: children ?? [
          text({ item: "water", add: 1 }),
          text({ item: "water", add: -1 }),
          text({ item: "mood", set: "good" }),
          text({ item: "mood", set: null }),
          text({ item: "smoke", today: true }),
          { type: "Text", text: "r", check: { list: "habits", item: "run" } },
        ],
      },
    },
  },
}) as WidgetDefinition;

async function harnessFor(body: unknown, pair: Record<string, unknown> = {}) {
  const clock = testClock();
  const h = makeHarness({ clock });
  const created = await json(await h.req("POST", "/v1/builder/definitions", { body }));
  expect((await publish(h, created.id)).status).toBe(200);
  const device = await pairDevice(h, pair);
  return { h, clock, id: created.id as string, device };
}
const valuesHarness = (children?: any[], pair?: Record<string, unknown>) => {
  const { id: _id, ...body } = storeDefinition(children);
  return harnessFor(body, pair);
};

const post = (h: Harness, token: string, path: string, body: unknown) => h.req("POST", `/v1/device/${path}`, { token, body });
const snap = async (h: Harness, token: string, id: string, family = "systemSmall") => {
  const res = await h.req("GET", `/v1/device/snapshots/${id}?family=${family}`, { token });
  expect(res.status).toBe(200);
  return json(res);
};
const nowIso = (clock: Clock) => new Date(clock.now()).toISOString();

describe("S1 variants", () => {
  it("Water small: Glasses at 2 has the + and − variants, and the + root shows 3", async () => {
    const { h, id, device } = await harnessFor({ templateId: "tpl_water" });
    await post(h, device.token, "values", { definitionId: id, store: "water", item: "glasses", add: 2 });
    const s = await snap(h, device.token, id);
    expect(SnapshotSchema.safeParse(s).success).toBe(true);
    const [minus, plus] = s.root.children[5].children.map((z: any) => z.change);
    expect(plus.variant).toBe(keyOf("change:water/glasses/add/1"));
    expect(minus.variant).toBe(keyOf("change:water/glasses/add/-1"));
    expect(Object.keys(s.variants).sort()).toEqual([minus.variant, plus.variant].sort());
    expect(s.variants[plus.variant].root.children[2].text).toBe("3");
    expect(s.variants[minus.variant].root.children[2].text).toBe("1");
    expect(s.day).toBe(TODAY);
    expect(s.timeZone).toBe("Europe/Madrid");
    // Variant roots carry no variants and no variant keys of their own.
    expect(s.variants[plus.variant].root.children[5].children.map((z: any) => z.change.variant)).toEqual([undefined, undefined]);
    expect(s.variants[plus.variant].root.children[5].children[1].change.value).toBe(3);
  });

  it("Water small: Glasses at 0 has only the + variant (− would be a clamped no-op)", async () => {
    const { h, id, device } = await harnessFor({ templateId: "tpl_water" });
    const s = await snap(h, device.token, id);
    const [minus, plus] = s.root.children[5].children.map((z: any) => z.change);
    expect(minus.variant).toBeUndefined();
    expect(Object.keys(s.variants)).toEqual([plus.variant]);
    expect(s.variants[plus.variant].root.children[2].text).toBe("1");
  });

  it("habit tracker: the check variant shows the item done", async () => {
    const { h, id, device } = await harnessFor({ templateId: "tpl_habit_tracker" });
    const s = await snap(h, device.token, id, "systemMedium");
    const check = s.root.children[0].children[3].check;
    expect(check).toMatchObject({ done: false, variant: keyOf(`check:habits/${check.item}/true`) });
    const variant = s.variants[check.variant].root.children[0].children[3].check;
    expect(variant).toMatchObject({ item: check.item, done: true });
    expect(variant.variant).toBeUndefined();
  });

  it("the same action has the same key in the small, medium and screen snapshots", async () => {
    const { h, id, device } = await harnessFor({ templateId: "tpl_water" });
    await post(h, device.token, "values", { definitionId: id, store: "water", item: "glasses", add: 2 });
    const small = await snap(h, device.token, id, "systemSmall");
    const medium = await snap(h, device.token, id, "systemMedium");
    const screen = await json(await h.req("GET", `/v1/device/screens/${id}/water`, { token: device.token }));
    const plusKey = (s: any) => actionsOf(s.root).find((a) => a.add === 1).variant;
    expect(plusKey(small)).toBe(keyOf("change:water/glasses/add/1"));
    expect(plusKey(medium)).toBe(plusKey(small));
    expect(plusKey(screen)).toBe(plusKey(small));
    expect(screen.day).toBe(TODAY);
    expect(screen.timeZone).toBe("Europe/Madrid");
    expect(Object.keys(screen.variants)).toContain(plusKey(small));
    expect(screen.variants[plusKey(screen)].root).toBeDefined();
  });

  it("no-op taps get no variant; nodes with the same action share one key", async () => {
    const { h, id, device } = await valuesHarness([
      text({ item: "water", add: 1 }), text({ item: "water", add: 1 }), text({ item: "water", add: -1 }),
      text({ item: "mood", set: "good" }), text({ item: "mood", set: null }), text({ item: "trip", set: null }),
      text({ item: "smoke", set: null }), text({ item: "smoke", today: true }),
    ]);
    await post(h, device.token, "values", { definitionId: id, store: "v", item: "mood", set: "good" });
    const s = await snap(h, device.token, id);
    const keys = s.root.children.map((c: any) => c.change.variant);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[0]).toBeDefined();
    expect(keys[2]).toBeUndefined(); // clamped
    expect(keys[3]).toBeUndefined(); // already "good"
    expect(keys[4]).toBe(keyOf("change:v/mood/clear/"));
    expect(keys[5]).toBeUndefined(); // nothing stored to clear
    expect(keys[6]).toBeUndefined(); // no stored date to clear
    expect(keys[7]).toBe(keyOf("change:v/smoke/today/"));
    expect(Object.keys(s.variants)).toHaveLength(3);
  });

  it(`keeps the first ${VARIANT_LIMITS.perSnapshot} distinct keys in tree order`, async () => {
    const children = Array.from({ length: 10 }, (_, i) => text({ item: "steps", add: i + 1 }));
    children.splice(2, 0, text({ item: "steps", add: 1 })); // a duplicate doesn't use a slot
    const { h, id, device } = await valuesHarness(children);
    const s = await snap(h, device.token, id);
    const keys = s.root.children.map((c: any) => c.change.variant);
    expect(Object.keys(s.variants)).toHaveLength(8);
    expect(keys.filter((k: unknown) => k !== undefined)).toHaveLength(9); // 8 distinct, 1 shared
    expect(keys.slice(0, 9).every((k: unknown) => k !== undefined)).toBe(true);
    expect(keys.slice(9)).toEqual([undefined, undefined]);
  });

  it("writes nothing, logs no value event and pushes nothing when resolving variants", async () => {
    const { h, id, device } = await valuesHarness();
    await snap(h, device.token, id);
    expect(h.db.listStoreValues("demo-user", id, "v")).toEqual([]);
    expect(h.db.listCheckins("demo-user", id, "habits")).toEqual([]);
    expect((await events(h)).filter((e) => e.type === "value.set" || e.type === "check.set" || e.type === "push.scheduled")).toEqual([]);
  });

  it("the hash covers day and timeZone: the next day, same root, new hash, 200 with the new day", async () => {
    const { h, clock, id, device } = await harnessFor({ templateId: "tpl_water" });
    const first = await h.req("GET", `/v1/device/snapshots/${id}?family=systemSmall`, { token: device.token });
    const before = await json(first);
    clock.set(T0 + 24 * 3_600_000);
    const next = await h.req("GET", `/v1/device/snapshots/${id}?family=systemSmall`, { token: device.token, headers: { "if-none-match": first.headers.get("etag")! } });
    expect(next.status).toBe(200);
    const after = await json(next);
    expect(after.root).toEqual(before.root);
    expect(after.day).toBe("2026-12-20");
    expect(after.hash).not.toBe(before.hash);
  });
});

describe("S2 tap day", () => {
  it("writes on the given day (yesterday) and answers it", async () => {
    const { h, id, device } = await valuesHarness();
    const res = await post(h, device.token, "values", { definitionId: id, store: "v", item: "water", add: 2, day: YESTERDAY });
    expect(await json(res)).toEqual({ value: 2, day: YESTERDAY });
    expect(h.db.listStoreValues("demo-user", id, "v")).toEqual([{ item: "water", day: YESTERDAY, value: "2" }]);
    const check = await post(h, device.token, "checks", { definitionId: id, list: "habits", item: "run", done: true, day: YESTERDAY });
    expect(await json(check)).toEqual({ done: true, day: YESTERDAY });
    expect(h.db.listCheckins("demo-user", id, "habits")).toEqual([{ item: "run", day: YESTERDAY }]);
    // The event carries that day.
    expect((await events(h)).find((e) => e.type === "check.set")!.detail.day).toBe(YESTERDAY);
  });

  it("a date item's today sets the date to `day`", async () => {
    const { h, id, device } = await valuesHarness();
    const res = await post(h, device.token, "values", { definitionId: id, store: "v", item: "smoke", today: true, day: YESTERDAY });
    expect(await json(res)).toEqual({ value: YESTERDAY, day: "" });
  });

  it("answers 400 too_late for a day that isn't today or yesterday (profile zone), and 400 invalid_body for a malformed day", async () => {
    const { h, id, device } = await valuesHarness();
    for (const day of ["2026-12-17", "2026-12-20", "2025-01-01"]) {
      for (const [path, body] of [
        ["values", { store: "v", item: "water", add: 1 }],
        ["checks", { list: "habits", item: "run", done: true }],
      ] as const) {
        const res = await post(h, device.token, path, { definitionId: id, ...body, day });
        expect({ day, status: res.status, error: (await json(res)).error }).toEqual({ day, status: 400, error: "too_late" });
      }
    }
    for (const day of ["2026-2-1", "2026-02-30", 5, "tomorrow"]) {
      expect((await post(h, device.token, "values", { definitionId: id, store: "v", item: "water", add: 1, day })).status).toBe(400);
      expect((await post(h, device.token, "checks", { definitionId: id, list: "habits", item: "run", done: true, day })).status).toBe(400);
    }
    expect(h.db.listStoreValues("demo-user", id, "v")).toEqual([]);
    expect(h.db.listCheckins("demo-user", id, "habits")).toEqual([]);
  });

  it("judges the day by the profile's zone, not the phone's (Madrid profile, 00:30 Madrid = 23:30 UTC the day before)", async () => {
    // The phone is in Los Angeles (15:30 on the 18th); the profile is Madrid (00:30 on the 19th).
    const { h, id, device } = await valuesHarness(undefined, { timeZone: "America/Los_Angeles" });
    const ok = await post(h, device.token, "values", { definitionId: id, store: "v", item: "water", add: 1, day: TODAY });
    expect(await json(ok)).toEqual({ value: 1, day: TODAY });
    expect(await json(await post(h, device.token, "values", { definitionId: id, store: "v", item: "water", add: 1, day: YESTERDAY }))).toEqual({ value: 1, day: YESTERDAY });
    expect((await post(h, device.token, "values", { definitionId: id, store: "v", item: "water", add: 1, day: "2026-12-17" })).status).toBe(400);
    // Without a day, the profile's today is used.
    expect(await json(await post(h, device.token, "values", { definitionId: id, store: "v", item: "water", add: 1 }))).toEqual({ value: 2, day: TODAY });
  });

  describe("check requestId", () => {
    const body = (id: string, over: Record<string, unknown> = {}) => ({ definitionId: id, list: "habits", item: "run", done: true, requestId: "c1", ...over });

    it("a reused id of the same kind is a no-op that answers the current state (on the recorded day)", async () => {
      const { h, id, device } = await valuesHarness();
      expect(await json(await post(h, device.token, "checks", body(id, { day: YESTERDAY })))).toEqual({ done: true, day: YESTERDAY });
      // A retry answers the recorded item and day, whatever the new body says.
      const retry = await post(h, device.token, "checks", body(id, { item: "read", done: false, day: TODAY }));
      expect(await json(retry)).toEqual({ done: true, day: YESTERDAY });
      expect(h.db.listCheckins("demo-user", id, "habits")).toEqual([{ item: "run", day: YESTERDAY }]);
      const row = h.db.getRequest("demo-user", id, "c1", new Date(T0).toISOString())!;
      expect(row).toMatchObject({ kind: "check", store: "habits", item: "run", day: YESTERDAY, before: "false", after: "true" });
    });

    it("a reused id of the other kind answers 409 request_conflict, both ways", async () => {
      const { h, id, device } = await valuesHarness();
      await post(h, device.token, "checks", body(id));
      const value = await post(h, device.token, "values", { definitionId: id, store: "v", item: "water", add: 1, requestId: "c1" });
      expect({ status: value.status, error: (await json(value)).error }).toEqual({ status: 409, error: "request_conflict" });
      await post(h, device.token, "values", { definitionId: id, store: "v", item: "water", add: 1, requestId: "v1" });
      const check = await post(h, device.token, "checks", body(id, { requestId: "v1" }));
      expect({ status: check.status, error: (await json(check)).error }).toEqual({ status: 409, error: "request_conflict" });
      expect(h.db.listStoreValues("demo-user", id, "v")).toEqual([{ item: "water", day: TODAY, value: "1" }]);
    });

    it("rejects a malformed requestId", async () => {
      const { h, id, device } = await valuesHarness();
      for (const requestId of ["", "bad id", 7, "a".repeat(65)]) {
        expect((await post(h, device.token, "checks", body(id, { requestId }))).status).toBe(400);
      }
    });
  });
});

describe("S3 undo", () => {
  const value = (id: string, requestId: string, over: Record<string, unknown>) => ({ definitionId: id, store: "v", item: "water", requestId, ...over });
  const undo = (h: Harness, token: string, id: string, requestId: string) => post(h, token, "undo", { definitionId: id, requestId });
  const code = async (res: Response) => ({ status: res.status, error: (await json(res)).error });

  it("puts the value before back and answers { value, day }; undoing twice is a safe no-op", async () => {
    const { h, id, device } = await valuesHarness();
    await post(h, device.token, "values", value(id, "a", { add: 3 }));
    await post(h, device.token, "values", value(id, "b", { add: 2 }));
    const row = h.db.getRequest("demo-user", id, "b", new Date(T0).toISOString())!;
    expect(row).toMatchObject({ kind: "value", store: "v", item: "water", before: "3", after: "5", day: TODAY, undoneAt: null });
    const res = await undo(h, device.token, id, "b");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ value: 3, day: TODAY });
    expect(h.db.getStoreValue("demo-user", id, "v", "water", TODAY)).toBe("3");
    expect(h.db.getRequest("demo-user", id, "b", new Date(T0).toISOString())!.undoneAt).not.toBeNull();
    // Even after another change (value no longer equals `after`), a second undo is a 200 no-op.
    await post(h, device.token, "values", value(id, "c", { add: 1 }));
    expect(await json(await undo(h, device.token, id, "b"))).toEqual({ value: 4, day: TODAY });
    expect(h.db.getStoreValue("demo-user", id, "v", "water", TODAY)).toBe("4");
  });

  it("encodes before/after as JSON text, with `null` for none and SQL NULL only for no change", async () => {
    const { h, id, device } = await valuesHarness();
    const at = new Date(T0).toISOString();
    await post(h, device.token, "values", value(id, "inc", { add: 1 }));
    await post(h, device.token, "values", value(id, "dec", { add: -1 }));
    await post(h, device.token, "values", value(id, "clamp", { add: -1 }));
    await post(h, device.token, "values", value(id, "mood", { item: "mood", set: "good" }));
    expect(h.db.getRequest("demo-user", id, "inc", at)).toMatchObject({ before: "null", after: "1" });
    expect(h.db.getRequest("demo-user", id, "dec", at)).toMatchObject({ before: "1", after: "null" });
    expect(h.db.getRequest("demo-user", id, "clamp", at)).toMatchObject({ before: null, after: null, day: TODAY });
    expect(h.db.getRequest("demo-user", id, "mood", at)).toMatchObject({ before: "null", after: '"good"' });
  });

  it("undoes a clear and a decrement to 0 (the value comes back)", async () => {
    const { h, id, device } = await valuesHarness();
    await post(h, device.token, "values", value(id, "m1", { item: "mood", set: "good" }));
    await post(h, device.token, "values", value(id, "m2", { item: "mood", set: null }));
    expect(h.db.getStoreValue("demo-user", id, "v", "mood", TODAY)).toBeUndefined();
    expect(await json(await undo(h, device.token, id, "m2"))).toEqual({ value: "good", day: TODAY });
    expect(h.db.getStoreValue("demo-user", id, "v", "mood", TODAY)).toBe("good");

    await post(h, device.token, "values", value(id, "w1", { add: 1 }));
    await post(h, device.token, "values", value(id, "w2", { add: -1 }));
    expect(h.db.getStoreValue("demo-user", id, "v", "water", TODAY)).toBeUndefined();
    expect(await json(await undo(h, device.token, id, "w2"))).toEqual({ value: 1, day: TODAY });
    expect(h.db.getStoreValue("demo-user", id, "v", "water", TODAY)).toBe("1");
  });

  it("undoes a date item's `today` (back to the authored date) and a date clear", async () => {
    const { h, id, device } = await valuesHarness();
    await post(h, device.token, "values", value(id, "d1", { item: "smoke", today: true }));
    expect(await json(await undo(h, device.token, id, "d1"))).toEqual({ value: "2026-12-01", day: "" });
    await post(h, device.token, "values", value(id, "d2", { item: "trip", today: true }));
    await post(h, device.token, "values", value(id, "d3", { item: "trip", set: null }));
    expect(await json(await undo(h, device.token, id, "d3"))).toEqual({ value: TODAY, day: "" });
  });

  it("answers 409 changed_since when the value changed after the request, and changes nothing", async () => {
    const { h, id, device } = await valuesHarness();
    await post(h, device.token, "values", value(id, "a", { add: 1 }));
    await post(h, device.token, "values", value(id, "b", { add: 1 }));
    expect(await code(await undo(h, device.token, id, "a"))).toEqual({ status: 409, error: "changed_since" });
    expect(h.db.getStoreValue("demo-user", id, "v", "water", TODAY)).toBe("2");
    // Not recorded as undone: undoing b still works, then a is no longer in conflict.
    expect(await json(await undo(h, device.token, id, "b"))).toEqual({ value: 1, day: TODAY });
    expect(await json(await undo(h, device.token, id, "a"))).toEqual({ value: 0, day: TODAY });
  });

  it("works for 15 minutes, then answers 409 too_late", async () => {
    const { h, clock, id, device } = await valuesHarness();
    await post(h, device.token, "values", value(id, "a", { add: 1 }));
    await post(h, device.token, "values", value(id, "b", { add: 1 }));
    clock.set(T0 + 15 * MIN);
    expect((await undo(h, device.token, id, "b")).status).toBe(200);
    clock.set(T0 + 15 * MIN + 1);
    expect(await code(await undo(h, device.token, id, "a"))).toEqual({ status: 409, error: "too_late" });
    expect(h.db.getStoreValue("demo-user", id, "v", "water", TODAY)).toBe("1");
  });

  it("undoing a request that changed nothing is a 200 no-op", async () => {
    const { h, id, device } = await valuesHarness();
    await post(h, device.token, "values", value(id, "a", { add: 1 }));
    await post(h, device.token, "values", value(id, "down", { add: -5 })); // 1 down to 0: the row goes
    await post(h, device.token, "values", value(id, "noop", { add: -5 })); // at 0: clamped, nothing changes
    const res = await undo(h, device.token, id, "noop");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ value: 0, day: TODAY });
    expect(h.db.getStoreValue("demo-user", id, "v", "water", TODAY)).toBeUndefined();
  });

  it("answers a retry and an undo on the recorded day (a tap for yesterday answers yesterday)", async () => {
    const { h, id, device } = await valuesHarness();
    await post(h, device.token, "values", value(id, "y", { add: 2, day: YESTERDAY }));
    await post(h, device.token, "values", value(id, "t", { add: 1 }));
    expect(await json(await post(h, device.token, "values", value(id, "y", { add: 2, day: YESTERDAY })))).toEqual({ value: 2, day: YESTERDAY });
    expect(await json(await undo(h, device.token, id, "y"))).toEqual({ value: 0, day: YESTERDAY });
    expect(await json(await undo(h, device.token, id, "y"))).toEqual({ value: 0, day: YESTERDAY });
    expect(h.db.getStoreValue("demo-user", id, "v", "water", TODAY)).toBe("1");
  });

  it("undoes a check (and answers { done, day })", async () => {
    const { h, id, device } = await valuesHarness();
    const body = { definitionId: id, list: "habits", item: "run", requestId: "k1" };
    await post(h, device.token, "checks", { ...body, done: true });
    expect(await json(await undo(h, device.token, id, "k1"))).toEqual({ done: false, day: TODAY });
    expect(h.db.listCheckins("demo-user", id, "habits")).toEqual([]);
    expect(await json(await undo(h, device.token, id, "k1"))).toEqual({ done: false, day: TODAY });
    // Unchecking, then undoing, checks again.
    await post(h, device.token, "checks", { ...body, requestId: "k2", done: true });
    await post(h, device.token, "checks", { ...body, requestId: "k3", done: false });
    expect(await json(await undo(h, device.token, id, "k3"))).toEqual({ done: true, day: TODAY });
    // Changed since: a second device unchecks, then the first undoes its check.
    await post(h, device.token, "checks", { ...body, requestId: "k4", done: false });
    expect(await code(await undo(h, device.token, id, "k2"))).toEqual({ status: 409, error: "changed_since" });
  });

  it("logs value.set / check.set with undo: true, refreshes the snapshot and schedules a push", async () => {
    const { h, id, device } = await valuesHarness();
    await h.req("POST", "/v1/device/tokens", { token: device.token, body: { kind: "widget", token: "aa".repeat(32), environment: "sandbox" } });
    await snap(h, device.token, id); // registers the widget instance
    await post(h, device.token, "values", value(id, "a", { add: 3 }));
    await post(h, device.token, "checks", { definitionId: id, list: "habits", item: "run", done: true, requestId: "k" });
    const scheduled = (await events(h)).filter((e) => e.type === "push.scheduled").length;
    await undo(h, device.token, id, "a");
    await undo(h, device.token, id, "k");
    const log = await events(h);
    expect(log.find((e) => e.type === "value.set" && e.detail.undo)!.detail).toEqual({ store: "v", item: "water", kind: "count", value: 0, day: TODAY, undo: true });
    expect(log.find((e) => e.type === "check.set" && e.detail.undo)!.detail).toEqual({ list: "habits", item: "run", done: false, day: TODAY, undo: true });
    expect(log.filter((e) => e.type === "push.scheduled").length).toBeGreaterThan(scheduled);
    const s = await snap(h, device.token, id);
    expect(s.root.children[0].change.value).toBe(0);
    expect(s.root.children[5].check.done).toBe(false);
    // A repeated undo records nothing more.
    const count = (await events(h)).filter((e) => e.detail.undo).length;
    await undo(h, device.token, id, "a");
    expect((await events(h)).filter((e) => e.detail.undo).length).toBe(count);
  });

  describe("marker rows", () => {
    it("an unknown requestId answers 404 and leaves a marker; the same undo again answers 404 again", async () => {
      const { h, clock, id, device } = await valuesHarness();
      expect(await code(await undo(h, device.token, id, "ghost"))).toEqual({ status: 404, error: "not_found" });
      expect(h.db.getRequest("demo-user", id, "ghost", nowIso(clock))).toMatchObject({
        kind: "marker", store: "", item: "", before: null, after: null, undoneAt: nowIso(clock),
      });
      expect(await code(await undo(h, device.token, id, "ghost"))).toEqual({ status: 404, error: "not_found" });
      expect(h.db.countStoreRequests("demo-user", id)).toBe(1);
      // 24 h later the marker is gone, and the id is unknown again.
      clock.set(T0 + 25 * 3_600_000);
      expect(h.db.getRequest("demo-user", id, "ghost", nowIso(clock))).toBeUndefined();
      expect((await undo(h, device.token, id, "ghost")).status).toBe(404);
    });

    it("keeps at most MARKER_LIMIT markers per user and definition; beyond that an unknown undo is a plain 404", async () => {
      const { h, clock, id, device } = await valuesHarness();
      for (let i = 0; i < MARKER_LIMIT + 5; i++) {
        expect((await undo(h, device.token, id, `ghost${i}`)).status).toBe(404);
      }
      expect(h.db.countStoreRequests("demo-user", id)).toBe(MARKER_LIMIT);
      expect(h.db.getRequest("demo-user", id, `ghost${MARKER_LIMIT}`, nowIso(clock))).toBeUndefined();
    });

    it("undo, then a value tap with that id: 200 with the item's current state and nothing changes", async () => {
      const { h, id, device } = await valuesHarness();
      await undo(h, device.token, id, "late");
      await post(h, device.token, "values", value(id, "other", { add: 2 }));
      const res = await post(h, device.token, "values", value(id, "late", { add: 5 }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ value: 2, day: TODAY });
      expect(h.db.getStoreValue("demo-user", id, "v", "water", TODAY)).toBe("2");
      expect((await events(h)).filter((e) => e.type === "value.set")).toHaveLength(1);
      // Sent again, the same.
      expect(await json(await post(h, device.token, "values", value(id, "late", { add: 5 })))).toEqual({ value: 2, day: TODAY });
      // The tap is still checked as usual.
      expect((await post(h, device.token, "values", value(id, "late", { store: "nope", add: 5 }))).status).toBe(404);
      expect((await post(h, device.token, "values", value(id, "late", { item: "mood", add: 5 }))).status).toBe(400);
      // On its own day.
      expect(await json(await post(h, device.token, "values", value(id, "late", { add: 5, day: YESTERDAY })))).toEqual({ value: 0, day: YESTERDAY });
    });

    it("undo, then a check tap with that id: 200 with the item's state and nothing changes", async () => {
      const { h, id, device } = await valuesHarness();
      await undo(h, device.token, id, "late");
      await post(h, device.token, "checks", { definitionId: id, list: "habits", item: "read", done: true, requestId: "x" });
      const res = await post(h, device.token, "checks", { definitionId: id, list: "habits", item: "run", done: true, requestId: "late" });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ done: false, day: TODAY });
      expect(h.db.listCheckins("demo-user", id, "habits")).toEqual([{ item: "read", day: TODAY }]);
      expect((await events(h)).filter((e) => e.type === "check.set")).toHaveLength(1);
      // A marker answers either kind, never request_conflict.
      expect((await post(h, device.token, "values", value(id, "late", { add: 1 }))).status).toBe(200);
      expect((await post(h, device.token, "checks", { definitionId: id, list: "habits", item: "nope", done: true, requestId: "late" })).status).toBe(404);
    });
  });

  describe("body and ownership", () => {
    it("answers 400 invalid_body, 404 for an unknown or another user's definition, 401 without a token", async () => {
      const { h, id, device } = await valuesHarness();
      for (const body of [{}, { definitionId: id }, { requestId: "a" }, { definitionId: id, requestId: "bad id" }, { definitionId: 3, requestId: "a" }, [1]]) {
        expect(await code(await post(h, device.token, "undo", body))).toEqual({ status: 400, error: "invalid_body" });
      }
      expect((await undo(h, device.token, "wd_unknown", "a")).status).toBe(404);
      h.db.insertUser({ ...DEMO_USER, id: "other", name: "Other" });
      const other = { ...storeDefinition(), id: "wd_other" };
      h.db.insertDefinition("other", other, "2026-12-19T00:00:00.000Z");
      h.db.insertVersion("wd_other", 1, other, "2026-12-19T00:00:00.000Z");
      expect((await undo(h, device.token, "wd_other", "a")).status).toBe(404);
      expect(h.db.countStoreRequests("other", "wd_other")).toBe(0); // no marker for a definition that isn't yours
      expect((await h.req("POST", "/v1/device/undo", { body: { definitionId: id, requestId: "a" } })).status).toBe(401);
    });
  });

  it("runs in the (user, definition) queue shared with taps", async () => {
    const clock = testClock();
    const db = openDb(":memory:");
    const services = createServices({ config: { ...loadConfig({}), dbPath: ":memory:" }, db, clock, fetch });
    const definition = storeDefinition();
    db.insertDefinition(DEMO_USER.id, definition, "2026-12-19T00:00:00.000Z");
    db.insertVersion(definition.id, 1, definition, "2026-12-19T00:00:00.000Z");
    db.insertDevice({
      id: "dev", userId: DEMO_USER.id, name: "d", model: "m", osVersion: "1", appVersion: "1", locale: "en-US", timeZone: "UTC",
      tokenHash: "h", pairedAt: "2026-12-19T00:00:00.000Z",
    });
    const device = db.getActiveDevice("dev")!;
    await services.values.set(device, { definitionId: definition.id, store: "v", item: "water", add: 1, requestId: "u1" });
    let running = 0;
    let maxRunning = 0;
    const real = services.snapshots.refresh;
    services.snapshots.refresh = async (...args) => {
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
      services.undo.undo(device, { definitionId: definition.id, requestId: "u1" }),
      services.values.set(device, { definitionId: definition.id, store: "v", item: "water", add: 1 }),
      services.checks.set(device, { definitionId: definition.id, list: "habits", item: "run", done: true }),
    ]);
    expect(maxRunning).toBe(1);
    db.close();
  });
});

describe("migration of old store_requests tables", () => {
  it("adds kind, before, after, day and undone_at on start-up; old rows keep working; then record and undo", async () => {
    const dir = mkdtempSync(join(tmpdir(), "widgfred-old-"));
    const path = join(dir, "old.db");
    try {
      const old = new DatabaseSync(path);
      old.exec(`CREATE TABLE store_requests (
        user_id TEXT NOT NULL, definition_id TEXT NOT NULL, request_id TEXT NOT NULL, store TEXT NOT NULL, item TEXT NOT NULL,
        created_at TEXT NOT NULL, PRIMARY KEY (user_id, definition_id, request_id));`);
      old.prepare("INSERT INTO store_requests VALUES (?, ?, ?, ?, ?, ?)").run("demo-user", "wd_v", "old-1", "v", "water", new Date(T0 - MIN).toISOString());
      old.close();

      const clock = testClock();
      const db = openDb(path);
      expect(db.getRequest("demo-user", "wd_v", "old-1", nowIso(clock))).toMatchObject({
        kind: "value", store: "v", item: "water", before: null, after: null, day: null, undoneAt: null,
      });

      const services = createServices({ config: { ...loadConfig({}), dbPath: path }, db, clock, fetch });
      const definition = storeDefinition();
      db.insertDefinition(DEMO_USER.id, definition, "2026-12-19T00:00:00.000Z");
      db.insertVersion(definition.id, 1, definition, "2026-12-19T00:00:00.000Z");
      db.insertDevice({
        id: "dev", userId: DEMO_USER.id, name: "d", model: "m", osVersion: "1", appVersion: "1", locale: "en-US", timeZone: "UTC",
        tokenHash: "h", pairedAt: "2026-12-19T00:00:00.000Z",
      });
      const device = db.getActiveDevice("dev")!;
      // The old row still answers a retry, and undoing it is a no-op (nothing was recorded).
      expect(await services.values.set(device, { definitionId: "wd_v", store: "v", item: "water", add: 1, requestId: "old-1" })).toEqual({ value: 0, day: TODAY });
      expect(await services.undo.undo(device, { definitionId: "wd_v", requestId: "old-1" })).toEqual({ value: 0, day: TODAY });
      // A new request is recorded and undone.
      expect(await services.values.set(device, { definitionId: "wd_v", store: "v", item: "water", add: 2, requestId: "new-1" })).toEqual({ value: 2, day: TODAY });
      expect(await services.undo.undo(device, { definitionId: "wd_v", requestId: "new-1" })).toEqual({ value: 0, day: TODAY });
      expect(db.getRequest("demo-user", "wd_v", "new-1", nowIso(clock))).toMatchObject({ before: "null", after: "2", undoneAt: nowIso(clock) });
      db.close();

      // Opening it again is harmless (the columns already exist).
      const again = openDb(path);
      expect(again.getRequest("demo-user", "wd_v", "new-1", nowIso(clock))).toBeDefined();
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("S4 activity", () => {
  it("passes detail.undo: true on value.set and check.set entries that came from an undo, and nothing otherwise", async () => {
    const { h, id, device } = await valuesHarness();
    await post(h, device.token, "values", { definitionId: id, store: "v", item: "water", add: 2, requestId: "a" });
    await post(h, device.token, "checks", { definitionId: id, list: "habits", item: "run", done: true, requestId: "k" });
    await post(h, device.token, "undo", { definitionId: id, requestId: "a" });
    await post(h, device.token, "undo", { definitionId: id, requestId: "k" });
    const rows = (await json(await h.req("GET", `/v1/device/apps/${id}/activity`, { token: device.token }))) as any[];
    const sets = rows.filter((r) => r.type === "value.set" || r.type === "check.set");
    expect(sets.map((r) => [r.type, r.detail.undo])).toEqual([
      ["check.set", true], ["value.set", true], ["check.set", undefined], ["value.set", undefined],
    ]);
    expect(sets.every((r) => r.detail.undo === undefined || r.detail.undo === true)).toBe(true);
    expect(sets.filter((r) => !("undo" in r.detail))).toHaveLength(2);
    expect(sets[1].detail).toMatchObject({ store: "v", item: "water", value: 0, undo: true });
    expect(sets[0].detail).toMatchObject({ list: "habits", item: "run", done: false, undo: true });
  });
});
