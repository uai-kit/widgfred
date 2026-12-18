import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeHarness, pairDevice, type Harness } from "./helpers.ts";

let h: Harness;
beforeEach(() => {
  h = makeHarness();
});
afterEach(() => vi.useRealTimers());

const pairBody = (code: string) => ({
  code, name: "iPhone", model: "iPhone16,1", osVersion: "26.0", appVersion: "0.1", locale: "en-US", timeZone: "Europe/Madrid",
});

describe("pairing", () => {
  it("issues an 8-char code from the safe alphabet, stored only as a hash", async () => {
    const res = await h.req("POST", "/v1/builder/pairing-codes");
    expect(res.status).toBe(201);
    const { code, expiresAt, pairUrl } = (await res.json()) as { code: string; expiresAt: string; pairUrl: string };
    expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
    expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(4 * 60_000);
    expect(pairUrl).toBe(`widgfred://pair?code=${code}&api=${encodeURIComponent("http://localhost:8787")}`);
    // The plain code is not a key in the table, only its hash is.
    expect(h.db.consumePairingCode(code, new Date().toISOString())).toBeUndefined();
  });

  it("pairs a device, which can then call /me and shows up in the builder", async () => {
    const { deviceId, token } = await pairDevice(h);
    expect(deviceId).toMatch(/^dev_/);
    const me = await h.req("GET", "/v1/device/me", { token });
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ deviceId, userId: "demo-user", name: "Marcos's iPhone" });
    const devices = (await (await h.req("GET", "/v1/builder/devices")).json()) as any[];
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({ id: deviceId, tokens: { widget: false, apns: false }, push: { sent: 0, failed: 0 } });
  });

  it("rejects a reused code", async () => {
    const { code } = (await (await h.req("POST", "/v1/builder/pairing-codes")).json()) as { code: string };
    expect((await h.req("POST", "/v1/device/pair", { body: pairBody(code) })).status).toBe(201);
    const again = await h.req("POST", "/v1/device/pair", { body: pairBody(code) });
    expect(again.status).toBe(400);
    expect(await again.json()).toMatchObject({ error: "invalid_code" });
  });

  it("rejects unknown and expired codes", async () => {
    expect((await h.req("POST", "/v1/device/pair", { body: pairBody("ZZZZZZZZ") })).status).toBe(400);

    vi.useFakeTimers();
    const { code } = (await (await h.req("POST", "/v1/builder/pairing-codes")).json()) as { code: string };
    vi.advanceTimersByTime(5 * 60_000 + 1000);
    const expired = await h.req("POST", "/v1/device/pair", { body: pairBody(code) });
    expect(expired.status).toBe(400);
    expect(await expired.json()).toMatchObject({ error: "invalid_code" });
  });
});

describe("device auth", () => {
  it("answers 401 revoked without a token, with a wrong token, and after the builder deletes the device", async () => {
    const { deviceId, token } = await pairDevice(h);
    for (const t of [undefined, "nope"]) {
      const res = await h.req("GET", "/v1/device/me", { token: t });
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ error: "revoked" });
    }

    expect((await h.req("DELETE", `/v1/builder/devices/${deviceId}`)).status).toBe(204);
    const res = await h.req("GET", "/v1/device/me", { token });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: "revoked" });
    expect(await (await h.req("GET", "/v1/builder/devices")).json()).toEqual([]);
  });

  it("revokes from the device side too and deletes its push tokens", async () => {
    const { deviceId, token } = await pairDevice(h);
    await h.req("POST", "/v1/device/tokens", { token, body: { kind: "apns", token: "ab".repeat(32), environment: "sandbox" } });
    expect(h.db.listPushTokens(deviceId)).toHaveLength(1);
    expect((await h.req("DELETE", "/v1/device", { token })).status).toBe(204);
    expect(h.db.listPushTokens(deviceId)).toHaveLength(0);
    expect((await h.req("GET", "/v1/device/me", { token })).status).toBe(401);
  });

  it("updates lastSeenAt on authenticated calls", async () => {
    const { deviceId, token } = await pairDevice(h);
    expect(h.db.getActiveDevice(deviceId)!.lastSeenAt).toBeNull();
    await h.req("GET", "/v1/device/me", { token });
    expect(h.db.getActiveDevice(deviceId)!.lastSeenAt).not.toBeNull();
  });

  it("upserts push tokens per device and kind, and validates the body", async () => {
    const { deviceId, token } = await pairDevice(h);
    const put = (body: unknown) => h.req("POST", "/v1/device/tokens", { token, body });
    expect((await put({ kind: "widget", token: "aa", environment: "sandbox" })).status).toBe(204);
    expect((await put({ kind: "widget", token: "bb", environment: "production" })).status).toBe(204);
    expect(h.db.listPushTokens(deviceId)).toEqual([{ deviceId, kind: "widget", token: "bb", environment: "production" }]);
    expect((await put({ kind: "other", token: "aa", environment: "sandbox" })).status).toBe(400);
  });
});
