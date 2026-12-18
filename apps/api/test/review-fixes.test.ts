// Regression tests for the pre-PR review findings (R3-001, R4-001, R4-002, republish push).
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createApnsTransport } from "../src/push/apns.ts";
import { loadConfig } from "../src/config.ts";
import { createResolver } from "../src/resolver/index.ts";
import { createSources } from "../src/sources/index.ts";
import { systemClock } from "../src/types.ts";
import { createDefinition, events, makeHarness, pairDevice, placeWidget, publish } from "./helpers.ts";

describe("screen lookup uses own keys only (R3-001)", () => {
  it.each(["__proto__", "constructor", "toString"])("GET /v1/device/screens/:id/%s → 404", async (screen) => {
    const h = makeHarness();
    const def = await createDefinition(h, "tpl_news_reader");
    expect((await publish(h, def.id)).status).toBe(200);
    const device = await pairDevice(h);
    const res = await h.req("GET", `/v1/device/screens/${def.id}/${screen}?params=${encodeURIComponent("{}")}`, { token: device.token });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: "not_found" });
  });
});

describe("upstream source fetches are bounded (R4-001)", () => {
  it("a hung web app fails the resolve instead of hanging it", async () => {
    const h = makeHarness({
      config: { sourceTimeoutMs: 200 },
      // the web app accepts the connection and never answers
      fetch: (_input, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
      }),
    });
    const def = await createDefinition(h);
    const started = Date.now();
    const res = await h.req("POST", "/v1/builder/preview", { body: { definition: (await (await h.req("GET", `/v1/builder/definitions/${def.id}`)).json() as any).draft, data: "live" } });
    expect(Date.now() - started).toBeLessThan(3000);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { issues: { level: string; message: string }[] };
    // the error must come from the abort, not from some unrelated failure
    expect(body.issues).toContainEqual(expect.objectContaining({
      level: "error", message: expect.stringMatching(/data source "bookings" failed: .*(abort|timeout|timed out)/i),
    }));
  }, 10_000);

  it.each(["abc", "0", "-5"])("rejects SOURCE_TIMEOUT_MS=%s at startup", (value) => {
    expect(() => loadConfig({ SOURCE_TIMEOUT_MS: value })).toThrow(/SOURCE_TIMEOUT_MS/);
  });
});

describe("resolver screen lookup uses own keys only (round 2)", () => {
  it.each(["constructor", "toString", "__proto__"])("resolveScreen(%s) reports a missing screen", async (screen) => {
    const h = makeHarness();
    const { TEMPLATES } = await import("@widgfred/schema");
    const definition = TEMPLATES.find((t) => t.id === "tpl_news_reader")!;
    const resolver = createResolver({ sources: createSources({ ...sourceDeps(h), clock: systemClock }), clock: systemClock });
    const out = await resolver.resolveScreen({ definition, version: 1, user: h.db.getUser("demo-user")!, data: "sample", screen, params: {} });
    expect(out.snapshot).toBeUndefined();
    expect(out.issues).toContainEqual(expect.objectContaining({ level: "error", message: `no screen "${screen}"` }));
  });
});

function sourceDeps(h: ReturnType<typeof makeHarness>) {
  return { webAppUrl: h.config.webAppUrl, serviceToken: h.config.serviceToken, timeoutMs: 1000, fetch: (i: any, init: any) => h.app.request(i, init) as any };
}

describe("APNs signing key load is retried after a failure (R4-002)", () => {
  it("recovers once the key file becomes readable", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-apns-"));
    const keyPath = join(dir, "AuthKey_TEST.p8");
    const clock = { now: () => Date.now(), setTimeout, clearTimeout } as any;
    const sent: unknown[] = [];
    const transport = createApnsTransport(
      { keyPath, keyId: "KEYID12345", teamId: "TEAMID1234", bundleId: "com.example.widgfred" },
      clock,
      async (req) => { sent.push(req); return { status: 200, headers: { "apns-id": "x" }, body: "" }; },
    );
    const push = { deviceId: "d1", kind: "widget", token: "aa".repeat(32), environment: "sandbox" } as any;

    const first = await transport.send(push); // file missing
    expect(first.ok).toBe(false);

    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    writeFileSync(keyPath, privateKey.export({ type: "pkcs8", format: "pem" }));
    const second = await transport.send(push);
    expect(second.ok).toBe(true);
    expect(sent).toHaveLength(1);
  });
});

describe("republishing identical content doesn't spend push budget", () => {
  it("schedules no push when no family's render tree changed", async () => {
    const h = makeHarness();
    const def = await createDefinition(h);
    await publish(h, def.id);
    await placeWidget(h, def.id);
    await publish(h, def.id); // same content, new version number
    expect((await events(h)).filter((e) => e.type === "push.scheduled")).toHaveLength(0);
  });
});
