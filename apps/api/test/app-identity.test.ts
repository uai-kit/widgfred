import { describe, expect, it } from "vitest";
import { TEMPLATES, type WidgetDefinition } from "@widgfred/schema";
import type { Clock } from "../src/types.ts";
import { createDefinition, makeHarness, pairDevice, publish, type Harness } from "./helpers.ts";

const json = async (res: Response) => (await res.json()) as any;

/** A clock the test moves by hand; timers never fire. */
const handClock = (start: number): Clock & { set(ms: number): void } => {
  let t = start;
  return { now: () => t, set: (ms) => void (t = ms), setTimeout: () => () => {} };
};

const T1 = Date.UTC(2026, 11, 19, 8, 0, 0);
const T2 = Date.UTC(2026, 11, 20, 9, 30, 0);

async function save(h: Harness, id: string, patch: (d: any) => void) {
  const got = await json(await h.req("GET", `/v1/builder/definitions/${id}`));
  const draft = structuredClone(got.draft);
  patch(draft);
  const res = await h.req("PUT", `/v1/builder/definitions/${id}`, { body: draft });
  expect(res.status).toBe(200);
}

describe("GET /v1/device/definitions: app, home, publishedAt", () => {
  it("adds publishedAt of the current version, and omits app and home for a definition without them", async () => {
    const clock = handClock(T1);
    const h = makeHarness({ clock });
    const def = await createDefinition(h, "tpl_bookings_today");
    await save(h, def.id, (d) => void delete d.app); // the starter template sets one
    await publish(h, def.id);
    const device = await pairDevice(h);

    const [row] = await json(await h.req("GET", "/v1/device/definitions", { token: device.token }));
    expect(row).toMatchObject({ id: def.id, version: 1, publishedAt: new Date(T1).toISOString() });
    expect(row).not.toHaveProperty("app");
    expect(row).not.toHaveProperty("home");

    clock.set(T2);
    await publish(h, def.id);
    const [again] = await json(await h.req("GET", "/v1/device/definitions", { token: device.token }));
    expect(again).toMatchObject({ version: 2, publishedAt: new Date(T2).toISOString() });
  });

  it("returns app as authored and home as app.home when it names a screen", async () => {
    const h = makeHarness();
    const def = await createDefinition(h, "tpl_habit_tracker");
    await publish(h, def.id);
    const device = await pairDevice(h);
    const habits = TEMPLATES.find((t) => t.id === "tpl_habit_tracker")!;

    const [row] = await json(await h.req("GET", "/v1/device/definitions", { token: device.token }));
    expect(row.app).toEqual(habits.app);
    expect(row.home).toBe("habits");
  });

  it("omits home when app.home is not set, even with screens (detail screens need tap params)", async () => {
    const h = makeHarness();
    const def = await createDefinition(h, "tpl_habit_tracker");
    await save(h, def.id, (d: WidgetDefinition) => {
      d.screens = { zeta: d.screens!.habits!, alpha: d.screens!.habits! };
      d.app = { icon: "star", color: "indigo" };
      for (const f of Object.values(d.families)) f!.root = { type: "Text", text: "x" } as any;
    });
    await publish(h, def.id);
    const device = await pairDevice(h);

    const [row] = await json(await h.req("GET", "/v1/device/definitions", { token: device.token }));
    expect(row.app).toEqual({ icon: "star", color: "indigo" });
    expect(row).not.toHaveProperty("home");
  });

  it("omits home when there are no screens, and rejects a draft whose app.home is not a screen", async () => {
    const h = makeHarness();
    const def = await createDefinition(h, "tpl_bookings_today");
    await save(h, def.id, (d) => void (d.app = { icon: "calendar", color: "#007AFF" }));
    await publish(h, def.id);
    const device = await pairDevice(h);
    const [row] = await json(await h.req("GET", "/v1/device/definitions", { token: device.token }));
    expect(row.app).toEqual({ icon: "calendar", color: "#007AFF" });
    expect(row).not.toHaveProperty("home");

    const got = await json(await h.req("GET", `/v1/builder/definitions/${def.id}`));
    const bad = await h.req("PUT", `/v1/builder/definitions/${def.id}`, { body: { ...got.draft, app: { home: "nope" } } });
    expect(bad.status).toBe(400);
    expect((await json(bad)).issues).toEqual([expect.objectContaining({ level: "error", path: "/app/home" })]);
    const badIcon = await h.req("PUT", `/v1/builder/definitions/${def.id}`, { body: { ...got.draft, app: { icon: "nope" } } });
    expect((await json(badIcon)).issues).toEqual([expect.objectContaining({ path: "/app/icon" })]);
  });
});
