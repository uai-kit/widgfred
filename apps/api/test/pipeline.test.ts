import { afterEach, describe, expect, it, vi } from "vitest";
import { countEvents, events, makeHarness, placeWidget, setupPlacedWidget, createDefinition, publish, type Harness } from "./helpers.ts";
import { signBody } from "../src/webhook.ts";

afterEach(() => vi.useRealTimers());

const BODY = JSON.stringify({ type: "booking.created", subscriptionKeys: ["hotel:h_mirador"], occurredAt: "2026-12-18T09:30:00Z" });

/** `h.req` JSON-encodes; webhooks need the exact raw bytes that were signed, so go through app.request. */
const rawPost = (h: Harness, body: string, signature?: string) =>
  h.app.request("/v1/events", { method: "POST", body, headers: signature ? { "x-widgfred-signature": signature } : {} });

describe("webhook signature", () => {
  it("rejects a missing or wrong signature with 401 and logs nothing", async () => {
    const h = makeHarness();
    expect((await rawPost(h, BODY)).status).toBe(401);
    expect((await rawPost(h, BODY, "sha256=" + "0".repeat(64))).status).toBe(401);
    expect((await rawPost(h, BODY, signBody("another-secret", BODY))).status).toBe(401);
    // Signature over a different body than the one sent.
    expect((await rawPost(h, BODY + " ", signBody(h.config.webhookSecret, BODY))).status).toBe(401);
    expect(await countEvents(h, "event.received")).toBe(0);
  });

  it("accepts a good signature and answers 202 with the affected count", async () => {
    const h = makeHarness();
    const res = await rawPost(h, BODY, signBody(h.config.webhookSecret, BODY));
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ affected: 0 });
    expect(await countEvents(h, "event.received")).toBe(1);
  });

  it("rejects a well-signed but malformed event", async () => {
    const h = makeHarness();
    const bad = JSON.stringify({ type: "booking.created" });
    expect((await rawPost(h, bad, signBody(h.config.webhookSecret, bad))).status).toBe(400);
  });
});

describe("event ingest", () => {
  it("re-resolves affected definitions and schedules a push for devices that placed them", async () => {
    const h = makeHarness();
    const { def, device } = await setupPlacedWidget(h);
    expect(h.db.getSnapshot("demo-user", def.id, "systemSmall")!.snapshot.root).toBeDefined();
    const before = h.db.getSnapshot("demo-user", def.id, "systemSmall")!.hash;

    // The mock web app creates the booking and calls back with a signed webhook, all in-process.
    const res = await h.req("POST", "/v1/builder/demo/bookings", { body: { guest: "Ada Lovelace" } });
    expect(res.status).toBe(201);
    expect(((await res.json()) as any).booking.guest).toBe("Ada Lovelace");

    const log = await events(h);
    expect(log.map((e) => e.type)).toEqual(expect.arrayContaining(["event.received", "snapshot.resolved", "push.scheduled"]));
    expect(log.find((e) => e.type === "event.received")!.detail).toMatchObject({ type: "booking.created", subscriptionKeys: ["hotel:h_mirador"] });
    expect(h.db.getSnapshot("demo-user", def.id, "systemSmall")!.hash).not.toBe(before);
    expect(log.find((e) => e.type === "push.scheduled")).toMatchObject({ deviceId: device.deviceId });
  });

  it("counts affected (user, definition) pairs, ignoring other subscription keys and unpublished drafts", async () => {
    const h = makeHarness();
    await setupPlacedWidget(h);
    await createDefinition(h, "tpl_next_arrival"); // draft only
    const other = JSON.stringify({ type: "booking.created", subscriptionKeys: ["hotel:h_other"] });
    expect(await (await rawPost(h, other, signBody(h.config.webhookSecret, other))).json()).toEqual({ affected: 0 });
    expect(await (await rawPost(h, BODY, signBody(h.config.webhookSecret, BODY))).json()).toEqual({ affected: 1 });
  });

  it("does not schedule a push when the resolved data did not change", async () => {
    const h = makeHarness();
    await setupPlacedWidget(h);
    const res = await rawPost(h, BODY, signBody(h.config.webhookSecret, BODY));
    expect(res.status).toBe(202);

    const log = await events(h);
    expect(log.filter((e) => e.type === "snapshot.unchanged")).toHaveLength(2); // both families, same hash
    expect(log.filter((e) => e.type === "push.scheduled")).toHaveLength(0);
  });

  it("does not serve stale cached data after a change signal", async () => {
    const h = makeHarness();
    const { def } = await setupPlacedWidget(h);
    const countText = () => (h.db.getSnapshot("demo-user", def.id, "systemSmall")!.snapshot.root as any).children[1].text;
    const first = countText();
    await h.req("POST", "/v1/builder/demo/bookings", { body: {} }); // within the 5 s source TTL
    expect(Number(countText())).toBe(Number(first) + 1);
  });

  it("pushes devices when a definition is published again with a changed layout", async () => {
    const h = makeHarness();
    const { def, device } = await setupPlacedWidget(h);
    const { draft } = (await (await h.req("GET", `/v1/builder/definitions/${def.id}`)).json()) as { draft: any };
    draft.families.systemSmall.root.children[1].weight = "heavy";
    expect((await h.req("PUT", `/v1/builder/definitions/${def.id}`, { body: draft })).status).toBe(200);
    await publish(h, def.id);
    const scheduled = (await events(h)).filter((e) => e.type === "push.scheduled");
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]).toMatchObject({ deviceId: device.deviceId, detail: { reason: "definition.published" } });
  });
});

describe("push debounce", () => {
  it("sends the first change immediately, then coalesces changes inside the window into one push per device", async () => {
    vi.useFakeTimers();
    const h = makeHarness(); // PUSH_MIN_INTERVAL_SECONDS defaults to 10
    const def = await createDefinition(h);
    await publish(h, def.id);
    const a = await placeWidget(h, def.id);
    const b = await placeWidget(h, def.id);
    const book = () => h.req("POST", "/v1/builder/demo/bookings", { body: {} });
    const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

    await book();
    await advance(0);
    expect(h.pushes).toHaveLength(2); // leading edge: one per device, right away

    for (let i = 0; i < 3; i++) {
      await advance(1000);
      await book(); // three more changes inside the 10 s window
    }
    expect(h.pushes).toHaveLength(2);

    await advance(10_000);
    expect(h.pushes).toHaveLength(4); // one trailing push per device, not three
    await advance(60_000);
    expect(h.pushes).toHaveLength(4);

    const log = await events(h);
    for (const d of [a.device, b.device]) {
      const mine = log.filter((e) => e.deviceId === d.deviceId);
      expect(mine.filter((e) => e.type === "push.sent")).toHaveLength(2);
      expect(mine.filter((e) => e.type === "push.scheduled" && e.detail.coalesced)).toHaveLength(2);
    }
  });

  it("waits out the remainder of the window after a push", async () => {
    vi.useFakeTimers();
    const h = makeHarness({ config: { pushMinIntervalSeconds: 30 } });
    const def = await createDefinition(h);
    await publish(h, def.id);
    await placeWidget(h, def.id);

    await h.req("POST", "/v1/builder/demo/bookings", { body: {} });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.pushes).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(10_000);
    await h.req("POST", "/v1/builder/demo/bookings", { body: {} });
    await vi.advanceTimersByTimeAsync(19_000);
    expect(h.pushes).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.pushes).toHaveLength(2);
  });

  it("does not push a device that was revoked while its timer was pending", async () => {
    vi.useFakeTimers();
    const h = makeHarness();
    const def = await createDefinition(h);
    await publish(h, def.id);
    const { device } = await placeWidget(h, def.id);

    await h.req("POST", "/v1/builder/demo/bookings", { body: {} });
    await h.req("DELETE", `/v1/builder/devices/${device.deviceId}`);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(h.pushes).toHaveLength(0);
  });

  it("logs the push and uses the widget token when both kinds exist", async () => {
    vi.useFakeTimers();
    const h = makeHarness();
    const def = await createDefinition(h);
    await publish(h, def.id);
    const { device } = await placeWidget(h, def.id);
    await h.req("POST", "/v1/device/tokens", { token: device.token, body: { kind: "apns", token: "bb".repeat(32), environment: "sandbox" } });

    await h.req("POST", "/v1/builder/demo/bookings", { body: {} });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.pushes.map((p) => p.kind)).toEqual(["widget"]);
    const sent = (await events(h)).find((e) => e.type === "push.sent")!;
    expect(sent.detail).toMatchObject({ kind: "widget", transport: "log", environment: "sandbox" });
  });
});
