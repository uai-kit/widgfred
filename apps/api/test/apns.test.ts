import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { decodeJwt, decodeProtectedHeader, importSPKI, jwtVerify } from "jose";
import type { ApnsConfig } from "../src/config.ts";
import { buildApnsRequest, createApnsTransport, type ApnsHttpRequest, type ApnsHttpResponse } from "../src/push/apns.ts";
import type { Clock } from "../src/types.ts";
import { createDefinition, events, makeHarness, placeWidget, publish } from "./helpers.ts";

let config: ApnsConfig;
let publicPem: string;

beforeAll(() => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const keyPath = join(mkdtempSync(join(tmpdir(), "widgfred-apns-")), "AuthKey_TEST.p8");
  writeFileSync(keyPath, privateKey.export({ type: "pkcs8", format: "pem" }));
  publicPem = publicKey.export({ type: "spki", format: "pem" }) as string;
  config = { keyPath, keyId: "KEYID12345", teamId: "TEAMID6789", bundleId: "com.example.widgfred" };
});
afterEach(() => vi.useRealTimers());

const manualClock = (start = 1_800_000_000_000): Clock & { advance(ms: number): void } => {
  let t = start;
  return { now: () => t, setTimeout: () => () => {}, advance: (ms) => void (t += ms) };
};

function fakeSession(respond: (req: ApnsHttpRequest) => ApnsHttpResponse = () => ({ status: 200, headers: { "apns-id": "uuid-1" }, body: "" })) {
  const requests: ApnsHttpRequest[] = [];
  return { requests, request: async (req: ApnsHttpRequest) => (requests.push(req), respond(req)) };
}

describe("APNs request building", () => {
  it("builds a widget push (iOS 26+)", () => {
    const req = buildApnsRequest({ kind: "widget", token: "abc123", environment: "sandbox" }, "com.example.widgfred", "JWT");
    expect(req).toEqual({
      host: "api.sandbox.push.apple.com",
      path: "/3/device/abc123",
      headers: {
        authorization: "bearer JWT",
        "apns-push-type": "widgets",
        "apns-topic": "com.example.widgfred.push-type.widgets",
        "apns-priority": "10",
      },
      body: '{"aps":{"content-changed":true}}',
    });
  });

  it("builds the silent fallback push and picks the production host by environment", () => {
    const req = buildApnsRequest({ kind: "apns", token: "def456", environment: "production" }, "com.example.widgfred", "JWT");
    expect(req.host).toBe("api.push.apple.com");
    expect(req.headers).toEqual({
      authorization: "bearer JWT",
      "apns-push-type": "background",
      "apns-topic": "com.example.widgfred",
      "apns-priority": "5",
    });
    expect(JSON.parse(req.body)).toEqual({ aps: { "content-available": 1 } });
  });
});

describe("APNs transport", () => {
  it("signs an ES256 provider token with kid and team id, and sends it", async () => {
    const clock = manualClock();
    const session = fakeSession();
    const transport = createApnsTransport(config, clock, session.request);

    const result = await transport.send({ kind: "widget", token: "abc", environment: "sandbox" });
    expect(result).toEqual({ ok: true, status: 200, apnsId: "uuid-1" });

    const jwt = session.requests[0]!.headers.authorization!.replace("bearer ", "");
    expect(decodeProtectedHeader(jwt)).toMatchObject({ alg: "ES256", kid: "KEYID12345" });
    expect(decodeJwt(jwt)).toMatchObject({ iss: "TEAMID6789", iat: Math.floor(clock.now() / 1000) });
    await expect(jwtVerify(jwt, await importSPKI(publicPem, "ES256"), { currentDate: new Date(clock.now()) })).resolves.toBeDefined();
  });

  it("reuses the token for 50 minutes, then mints a new one", async () => {
    const clock = manualClock();
    const session = fakeSession();
    const transport = createApnsTransport(config, clock, session.request);
    const send = () => transport.send({ kind: "apns", token: "abc", environment: "sandbox" });
    const auth = () => session.requests.map((r) => r.headers.authorization);

    await send();
    clock.advance(49 * 60_000);
    await send();
    expect(new Set(auth()).size).toBe(1);

    clock.advance(2 * 60_000);
    await send();
    expect(new Set(auth()).size).toBe(2);
  });

  it("maps an APNs error to its reason, and a network failure to status 0", async () => {
    const rejected = createApnsTransport(config, manualClock(), fakeSession(() => ({ status: 403, headers: {}, body: '{"reason":"ExpiredProviderToken"}' })).request);
    expect(await rejected.send({ kind: "widget", token: "a", environment: "sandbox" })).toEqual({ ok: false, status: 403, reason: "ExpiredProviderToken" });

    const down = createApnsTransport(config, manualClock(), async () => {
      throw new Error("connect ECONNREFUSED");
    });
    expect(await down.send({ kind: "widget", token: "a", environment: "sandbox" })).toEqual({ ok: false, status: 0, reason: "connect ECONNREFUSED" });
  });
});

/**
 * Fires the pending push timer, then waits for the dispatcher to log its outcome. The APNs transport
 * reads the .p8 key from disk on first use, which is real I/O that fake timers cannot advance.
 */
async function flushPush(h: ReturnType<typeof makeHarness>) {
  await vi.advanceTimersByTimeAsync(0);
  await vi.waitFor(async () => {
    const types = (await events(h)).map((e) => e.type);
    expect(types.some((t) => t === "push.sent" || t === "push.failed")).toBe(true);
  }, 5000);
}

describe("dispatching through APNs", () => {
  async function setup(respond: Parameters<typeof fakeSession>[0]) {
    vi.useFakeTimers();
    const session = fakeSession(respond);
    const h = makeHarness({ transport: createApnsTransport(config, { now: () => Date.now(), setTimeout: () => () => {} }, session.request) });
    const def = await createDefinition(h);
    await publish(h, def.id);
    const { device } = await placeWidget(h, def.id);
    return { h, session, device, def };
  }

  it("sends a widget push after a change and logs push.sent with the transport", async () => {
    const { h, session, device } = await setup(() => ({ status: 200, headers: { "apns-id": "abc" }, body: "" }));
    await h.req("POST", "/v1/builder/demo/bookings", { body: {} });
    await flushPush(h);

    expect(session.requests).toHaveLength(1);
    expect(session.requests[0]).toMatchObject({ host: "api.sandbox.push.apple.com", headers: { "apns-push-type": "widgets" } });
    const sent = (await events(h, `&deviceId=${device.deviceId}`)).find((e) => e.type === "push.sent")!;
    expect(sent.detail).toMatchObject({ kind: "widget", transport: "apns", status: 200, apnsId: "abc" });
    const [listed] = (await (await h.req("GET", "/v1/builder/devices")).json()) as any[];
    expect(listed.push).toMatchObject({ sent: 1, failed: 0 });
    expect(listed.push.lastSentAt).not.toBeNull();
  });

  it("deletes the token on 410 Unregistered and logs push.failed", async () => {
    const { h, device } = await setup(() => ({ status: 410, headers: {}, body: '{"reason":"Unregistered"}' }));
    expect(h.db.listPushTokens(device.deviceId)).toHaveLength(1);

    await h.req("POST", "/v1/builder/demo/bookings", { body: {} });
    await flushPush(h);

    expect(h.db.listPushTokens(device.deviceId)).toHaveLength(0);
    const failed = (await events(h)).find((e) => e.type === "push.failed")!;
    expect(failed.detail).toMatchObject({ kind: "widget", status: 410, reason: "Unregistered" });
    const [listed] = (await (await h.req("GET", "/v1/builder/devices")).json()) as any[];
    expect(listed).toMatchObject({ tokens: { widget: false, apns: false }, push: { sent: 0, failed: 1 } });
  });

  it("keeps the token on other failures", async () => {
    const { h, device } = await setup(() => ({ status: 429, headers: {}, body: '{"reason":"TooManyRequests"}' }));
    await h.req("POST", "/v1/builder/demo/bookings", { body: {} });
    await flushPush(h);
    expect(h.db.listPushTokens(device.deviceId)).toHaveLength(1);
  });

  it("falls back to the silent push when the device has no widget token", async () => {
    vi.useFakeTimers();
    const session = fakeSession();
    const h = makeHarness({ transport: createApnsTransport(config, { now: () => Date.now(), setTimeout: () => () => {} }, session.request) });
    const def = await createDefinition(h);
    await publish(h, def.id);
    await placeWidget(h, def.id, "systemSmall", "apns");

    await h.req("POST", "/v1/builder/demo/bookings", { body: {} });
    await flushPush(h);
    expect(session.requests[0]).toMatchObject({
      headers: { "apns-push-type": "background", "apns-topic": "com.example.widgfred", "apns-priority": "5" },
      body: '{"aps":{"content-available":1}}',
    });
  });
});
