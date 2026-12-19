import { describe, expect, it } from "vitest";
import { TEMPLATES, type WidgetDefinition } from "@widgfred/schema";
import { DEMO_USER } from "../src/db.ts";
import type { Clock } from "../src/types.ts";
import { createDefinition, makeHarness, pairDevice, publish, type Harness } from "./helpers.ts";

const json = async (res: Response) => (await res.json()) as any;

/** A clock the test moves by hand; timers never fire. */
const handClock = (start: number): Clock & { set(ms: number): void } => {
  let t = start;
  return { now: () => t, set: (ms) => void (t = ms), setTimeout: () => () => {} };
};

const T0 = Date.UTC(2026, 11, 19, 8, 0, 0); // 09:00 in Madrid, 2026-12-19
const DAY = 24 * 3600 * 1000;

const get = (h: Harness, token: string, path: string) => h.req("GET", `/v1/device${path}`, { token });
const check = (h: Harness, token: string, definitionId: string, item: string, done: boolean) =>
  h.req("POST", "/v1/device/checks", { token, body: { definitionId, list: "habits", item, done } });

async function habitHarness() {
  const clock = handClock(T0);
  const h = makeHarness({ clock });
  const def = await createDefinition(h, "tpl_habit_tracker");
  expect((await publish(h, def.id)).status).toBe(200);
  const a = await pairDevice(h);
  const b = await pairDevice(h, { name: "iPad" });
  return { h, clock, id: def.id, a, b };
}

/** A published definition stored directly (the builder would run a live resolve against the network). */
function insertPublished(h: Harness, userId: string, content: Record<string, unknown>, at: string) {
  const def = { schemaVersion: 1, refresh: { mode: "interval", minIntervalMinutes: 15, fallbackIntervalMinutes: 30 }, ...content } as unknown as WidgetDefinition;
  h.db.insertDefinition(userId, def, at);
  h.db.insertVersion(def.id, 1, def, at);
}

describe("GET /v1/device/apps/:definitionId/activity", () => {
  it("returns the definition's events newest first with allow-listed details, and thisDevice per caller", async () => {
    const { h, clock, id, a, b } = await habitHarness();
    clock.set(T0 + 1000);
    expect((await get(h, a.token, `/snapshots/${id}?family=systemSmall`)).status).toBe(200); // snapshot.fetched (A)
    clock.set(T0 + 2000);
    expect((await get(h, b.token, `/screens/${id}/habits?params=${encodeURIComponent('{"secret":"p"}')}`)).status).toBe(200); // screen.opened (B)
    clock.set(T0 + 3000);
    expect((await check(h, a.token, id, "water", true)).status).toBe(200); // check.set (A) + snapshot.resolved

    const res = await get(h, a.token, `/apps/${id}/activity`);
    expect(res.status).toBe(200);
    const rows = await json(res);

    // Publishing resolves 4 sizes; checking "water" changes only the Lock Screen ones (they count today's checks).
    expect(rows.map((r: any) => r.type)).toEqual([
      "snapshot.resolved", "snapshot.resolved", "check.set", "screen.opened", "snapshot.fetched",
      "snapshot.resolved", "snapshot.resolved", "snapshot.resolved", "snapshot.resolved", "definition.published",
    ]);
    // newest first
    const times = rows.map((r: any) => r.at);
    expect(times).toEqual([...times].sort().reverse());
    expect(rows[0].at).toBe(new Date(T0 + 3000).toISOString());
    expect(rows.at(-1).type).toBe("definition.published");

    const byType = (t: string) => rows.filter((r: any) => r.type === t);
    expect(byType("check.set")).toEqual([
      { at: new Date(T0 + 3000).toISOString(), type: "check.set", detail: { list: "habits", item: "water", itemName: "Drink Water", done: true, day: "2026-12-19" }, thisDevice: true },
    ]);
    expect(byType("screen.opened")).toEqual([
      { at: new Date(T0 + 2000).toISOString(), type: "screen.opened", detail: { screen: "habits" }, thisDevice: false },
    ]);
    expect(byType("snapshot.fetched")).toEqual([{ at: new Date(T0 + 1000).toISOString(), type: "snapshot.fetched", family: "systemSmall", detail: {}, thisDevice: true }]);
    expect(byType("definition.published")).toEqual([{ at: new Date(T0).toISOString(), type: "definition.published", detail: { version: 1 }, thisDevice: false }]);
    for (const r of byType("snapshot.resolved")) {
      expect(r.detail).toEqual({ version: 1 });
      expect(["systemSmall", "systemMedium", "accessoryCircular", "accessoryInline"]).toContain(r.family);
      expect(r.thisDevice).toBe(false);
    }

    // the other device sees the same events with thisDevice flipped, and no device id or stored detail leaks
    const asB = await json(await get(h, b.token, `/apps/${id}/activity`));
    expect(asB.find((r: any) => r.type === "check.set").thisDevice).toBe(false);
    expect(asB.find((r: any) => r.type === "screen.opened").thisDevice).toBe(true);
    const text = JSON.stringify(rows);
    for (const secret of [a.deviceId, b.deviceId, "hash", "previousHash", "params", '"p"']) expect(text).not.toContain(secret);
    for (const r of rows) expect(Object.keys(r).sort()).toEqual(expect.arrayContaining(["at", "type", "thisDevice"]));
  });

  it("leaves out other types (not_modified, push, unchanged) and other definitions' events", async () => {
    const { h, id, a } = await habitHarness();
    const other = await createDefinition(h, "tpl_bookings_today");
    await publish(h, other.id);
    const snap = await get(h, a.token, `/snapshots/${id}?family=systemSmall`);
    await h.req("GET", `/v1/device/snapshots/${id}?family=systemSmall`, { token: a.token, headers: { "if-none-match": snap.headers.get("etag")! } }); // not_modified
    await get(h, a.token, `/snapshots/${other.id}?family=systemSmall`);
    h.db.insertEvent({ at: new Date(T0).toISOString(), type: "push.scheduled", definitionId: id, deviceId: a.deviceId, detail: { reason: "x" } });
    h.db.insertEvent({ at: new Date(T0).toISOString(), type: "snapshot.unchanged", definitionId: id, detail: { hash: "h" } });

    const rows = await json(await get(h, a.token, `/apps/${id}/activity`));
    const types = new Set(rows.map((r: any) => r.type));
    expect([...types].sort()).toEqual(["definition.published", "snapshot.fetched", "snapshot.resolved"]);
    expect(rows.filter((r: any) => r.type === "snapshot.fetched")).toHaveLength(1);
  });

  it("omits itemName when the item is no longer in the published definition", async () => {
    const { h, id, a } = await habitHarness();
    await check(h, a.token, id, "water", true);
    const got = await json(await h.req("GET", `/v1/builder/definitions/${id}`));
    const draft = structuredClone(got.draft) as WidgetDefinition;
    const habits: any = draft.dataSources.find((d) => d.id === "habits");
    habits.tracker.items = habits.tracker.items.filter((i: any) => i.id !== "water");
    // the template's widgets list items by repeat, so removing one stays valid
    expect((await h.req("PUT", `/v1/builder/definitions/${id}`, { body: draft })).status).toBe(200);
    expect((await publish(h, id)).status).toBe(200);

    const rows = await json(await get(h, a.token, `/apps/${id}/activity`));
    const set = rows.find((r: any) => r.type === "check.set");
    expect(set.detail).toEqual({ list: "habits", item: "water", done: true, day: "2026-12-19" });
    expect(rows[0].type === "snapshot.resolved" || rows[0].type === "definition.published").toBe(true);
    expect(rows.find((r: any) => r.type === "definition.published").detail).toEqual({ version: 2 });
  });

  it("limits: default 50, 1–200, anything else is 400 invalid_limit", async () => {
    const { h, id, a } = await habitHarness();
    for (let i = 0; i < 60; i++) h.db.insertEvent({ at: new Date(T0 + i).toISOString(), type: "snapshot.fetched", definitionId: id, family: "systemSmall", detail: {} });

    expect(await json(await get(h, a.token, `/apps/${id}/activity`))).toHaveLength(50);
    expect(await json(await get(h, a.token, `/apps/${id}/activity?limit=3`))).toHaveLength(3);
    expect(await json(await get(h, a.token, `/apps/${id}/activity?limit=1`))).toHaveLength(1);
    expect((await json(await get(h, a.token, `/apps/${id}/activity?limit=200`))).length).toBeGreaterThan(60);
    for (const bad of ["0", "201", "10.5", "abc", "", "-1", "1e2", "+5", " 5"]) {
      const res = await get(h, a.token, `/apps/${id}/activity?limit=${encodeURIComponent(bad)}`);
      expect(res.status, `limit=${bad}`).toBe(400);
      expect(await json(res)).toMatchObject({ error: "invalid_limit" });
    }
  });

  it("is 404 for an unknown or unpublished definition and for another user's, 401 without a device", async () => {
    const { h, id, a } = await habitHarness();
    const draft = await createDefinition(h, "tpl_bookings_today"); // never published
    h.db.insertUser({ ...DEMO_USER, id: "u2", name: "Other" });
    insertPublished(h, "u2", { id: "wd_other", name: "Theirs", dataSources: [], families: { systemSmall: { root: { type: "Text", text: "x" } } } }, new Date(T0).toISOString());
    h.db.insertEvent({ at: new Date(T0).toISOString(), type: "definition.published", definitionId: "wd_other", detail: { version: 1 } });

    for (const target of ["wd_nope", draft.id, "wd_other"]) {
      for (const suffix of ["", "/activity"]) {
        const res = await get(h, a.token, `/apps/${target}${suffix}`);
        expect(res.status, `${target}${suffix}`).toBe(404);
        expect(await json(res)).toMatchObject({ error: "not_found" });
      }
    }
    // the ownership check comes before the limit check
    expect((await get(h, a.token, "/apps/wd_other/activity?limit=0")).status).toBe(404);
    expect((await h.req("GET", `/v1/device/apps/${id}/activity`)).status).toBe(401);
    expect((await h.req("GET", `/v1/device/apps/${id}`)).status).toBe(401);
  });

});

describe("GET /v1/device/apps/:definitionId", () => {
  it("describes a tracker app: identity, home, screens, permissions and data", async () => {
    const { h, clock, id, a } = await habitHarness();
    clock.set(T0 + DAY); // 2026-12-20
    await check(h, a.token, id, "run", true);
    clock.set(T0 + 2 * DAY);
    await check(h, a.token, id, "run", true);
    await check(h, a.token, id, "water", true);
    clock.set(T0 + 3 * DAY);
    await check(h, a.token, id, "water", true);
    await check(h, a.token, id, "water", false); // cleared: not stored

    const habits = TEMPLATES.find((t) => t.id === "tpl_habit_tracker")!;
    const items = (habits.dataSources.find((d) => d.id === "habits") as any).tracker.items.length;
    const res = await get(h, a.token, `/apps/${id}`);
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({
      id,
      name: habits.name,
      ...(habits.description !== undefined && { description: habits.description }),
      app: habits.app,
      version: 1,
      publishedAt: new Date(T0).toISOString(),
      families: ["systemSmall", "systemMedium", "accessoryCircular", "accessoryInline"],
      screens: ["habits"],
      home: "habits",
      permissions: [{ kind: "checkins" }, { kind: "push" }],
      data: { lists: [{ id: "habits", items, checkins: 3, since: "2026-12-20" }] },
    });
  });

  it("counts only this user's check-ins, and omits since when there are none", async () => {
    const { h, id, a } = await habitHarness();
    h.db.insertUser({ ...DEMO_USER, id: "u2", name: "Other" });
    h.db.setCheckin("u2", id, "habits", "run", "2026-01-01", new Date(T0).toISOString());
    const body = await json(await get(h, a.token, `/apps/${id}`));
    expect(body.data.lists).toHaveLength(1);
    expect(body.data.lists[0]).toMatchObject({ id: "habits", checkins: 0 });
    expect(body.data.lists[0]).not.toHaveProperty("since");
  });

  it("lists each distinct web API host (bindings as *), registered services, secret names once (names only), push last", async () => {
    const h = makeHarness({ config: { secrets: [{ name: "KEY_A", value: "vvv-secret-a", hosts: ["api.example.com"] }] } });
    insertPublished(h, DEMO_USER.id, {
      id: "wd_web", name: "Web", description: "Weather",
      dataSources: [
        { id: "a", http: { url: "https://api.example.com/v1/x?k={{ secrets.KEY_A }}", headers: { Authorization: "Bearer {{ secrets.KEY_B }}", "X-Again": "{{ secrets.KEY_A }}" } } },
        { id: "b", http: { url: "https://api.example.com:8443/other" } },
        { id: "c", http: { url: "https://{{ user.region }}.zones.test/p?q={{ user.id }}" } },
        { id: "d", http: { url: "https://Other.Example.org/z" } },
        { id: "e", http: { url: "{{ user.base }}/nothing" } },
        { id: "r", ref: "ds_bookings_today" },
      ],
      families: { systemSmall: { root: { type: "Text", text: "x" } } },
    }, new Date(T0).toISOString());
    const a = await pairDevice(h);

    const body = await json(await get(h, a.token, "/apps/wd_web"));
    expect(body.permissions).toEqual([
      { kind: "network", host: "api.example.com" },
      { kind: "network", host: "*.zones.test" },
      { kind: "network", host: "other.example.org" },
      { kind: "network", host: "*" },
      { kind: "service", name: "Bookings today" },
      { kind: "secret", name: "KEY_A" },
      { kind: "secret", name: "KEY_B" },
      { kind: "push" },
    ]);
    expect(body.data).toEqual({ lists: [] });
    expect(body).toMatchObject({ id: "wd_web", name: "Web", description: "Weather", version: 1, families: ["systemSmall"], screens: [] });
    expect(body).not.toHaveProperty("home");
    expect(body).not.toHaveProperty("app");
    expect(JSON.stringify(body)).not.toContain("vvv-secret-a");
  });

  it("keeps the literal host when only the scheme, port or user part is a binding; an unregistered ref shows its ref", async () => {
    const h = makeHarness();
    insertPublished(h, DEMO_USER.id, {
      id: "wd_web2", name: "Web 2",
      dataSources: [
        { id: "a", http: { url: "https://API.example.com:{{ user.port }}/x" } },
        { id: "b", http: { url: "{{ user.scheme }}://b.example.com/x" } },
        { id: "c", http: { url: "https://{{ user.name }}@c.example.com" } },
        { id: "r", ref: "ds_gone" },
      ],
      families: { systemSmall: { root: { type: "Text", text: "x" } } },
    }, new Date(T0).toISOString());
    const a = await pairDevice(h);
    const body = await json(await get(h, a.token, "/apps/wd_web2"));
    expect(body.permissions).toEqual([
      { kind: "network", host: "api.example.com" },
      { kind: "network", host: "b.example.com" },
      { kind: "network", host: "c.example.com" },
      { kind: "service", name: "ds_gone" },
      { kind: "push" },
    ]);
  });
});
