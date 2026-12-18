import { beforeEach, describe, expect, it } from "vitest";
import { SnapshotSchema } from "@widgfred/schema";
import { createDefinition, events, makeHarness, pairDevice, publish, setupPlacedWidget, type Harness } from "./helpers.ts";

let h: Harness;
beforeEach(() => {
  h = makeHarness();
});

describe("GET /v1/device/snapshots/:definitionId", () => {
  it("returns a valid snapshot with an ETag, then 304 for If-None-Match", async () => {
    const { def, device, etag } = await setupPlacedWidget(h);
    const url = `/v1/device/snapshots/${def.id}?family=systemSmall`;

    const res = await h.req("GET", url, { token: device.token });
    expect(res.status).toBe(200);
    const snapshot = (await res.json()) as any;
    expect(SnapshotSchema.safeParse(snapshot).success).toBe(true);
    expect(snapshot).toMatchObject({ definitionId: def.id, version: 1, family: "systemSmall", schemaVersion: 1 });
    expect(res.headers.get("etag")).toBe(`"${snapshot.hash}"`);
    expect(etag).toBe(res.headers.get("etag"));

    const cached = await h.req("GET", url, { token: device.token, headers: { "if-none-match": etag } });
    expect(cached.status).toBe(304);
    expect(await cached.text()).toBe("");

    const stale = await h.req("GET", url, { token: device.token, headers: { "if-none-match": '"old"' } });
    expect(stale.status).toBe(200);
  });

  it("logs snapshot.fetched and snapshot.not_modified with the deviceId", async () => {
    const { def, device, etag } = await setupPlacedWidget(h);
    await h.req("GET", `/v1/device/snapshots/${def.id}?family=systemSmall`, { token: device.token, headers: { "if-none-match": etag } });
    const log = await events(h, `&deviceId=${device.deviceId}`);
    expect(log.map((e) => e.type)).toEqual(expect.arrayContaining(["snapshot.fetched", "snapshot.not_modified", "device.paired"]));
    expect(log.every((e) => e.deviceId === device.deviceId)).toBe(true);
  });

  it("registers the instance implicitly", async () => {
    const { def, device } = await setupPlacedWidget(h, "systemMedium");
    expect(h.db.listInstancesOfDefinition(def.id, "demo-user")).toEqual([{ deviceId: device.deviceId, family: "systemMedium" }]);
  });

  it("answers 404 for unpublished definitions and for families the definition lacks", async () => {
    const def = await createDefinition(h);
    const device = await pairDevice(h);
    const get = (family: string) => h.req("GET", `/v1/device/snapshots/${def.id}?family=${family}`, { token: device.token });

    const unpublished = await get("systemSmall");
    expect(unpublished.status).toBe(404);
    expect(await unpublished.json()).toMatchObject({ error: "not_found" });

    await publish(h, def.id);
    expect((await get("systemLarge")).status).toBe(404);
    expect((await get("systemSmall")).status).toBe(200);
    expect((await get("bogus")).status).toBe(400);
  });

  it("requires device auth", async () => {
    const def = await createDefinition(h);
    expect((await h.req("GET", `/v1/device/snapshots/${def.id}?family=systemSmall`)).status).toBe(401);
  });

  it("lists published definitions and upserts instances idempotently", async () => {
    const def = await createDefinition(h);
    await createDefinition(h, "tpl_next_arrival"); // never published
    await publish(h, def.id);
    const device = await pairDevice(h);

    const list = await (await h.req("GET", "/v1/device/definitions", { token: device.token })).json();
    expect(list).toEqual([expect.objectContaining({ id: def.id, name: "Bookings today", version: 1, families: ["systemSmall", "systemMedium"] })]);

    const body = { definitionId: def.id, family: "systemSmall" };
    for (let i = 0; i < 2; i++) expect((await h.req("POST", "/v1/device/instances", { token: device.token, body })).status).toBe(204);
    expect(h.db.listInstancesOfDefinition(def.id, "demo-user")).toHaveLength(1);
    expect((await h.req("POST", "/v1/device/instances", { token: device.token, body: { ...body, definitionId: "wd_nope" } })).status).toBe(404);
  });
});
