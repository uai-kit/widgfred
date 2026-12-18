import type { Hono } from "hono";
import { loadConfig, type Config } from "../src/config.ts";
import { openDb, type Db } from "../src/db.ts";
import { createApp } from "../src/app.ts";
import type { PushRequest, PushResult, PushTransport } from "../src/push/transport.ts";
import type { Resolve, Transport } from "../src/sources/safeFetch.ts";
import type { Clock } from "../src/types.ts";

export interface Harness {
  app: Hono;
  db: Db;
  config: Config;
  /** Every push the dispatcher handed to the transport. */
  pushes: PushRequest[];
  /** What the fake transport answers next; defaults to success. */
  pushResult: { current: PushResult };
  req(method: string, path: string, opts?: { body?: unknown; token?: string; headers?: Record<string, string> }): Promise<Response>;
}

/**
 * The whole API in-process on an in-memory database. Both directions to the "web app" stay in-process:
 * data sources fetch through `app.request`, and the mock web app's webhooks are delivered the same way.
 */
export function makeHarness(
  opts: {
    clock?: Clock; transport?: PushTransport; config?: Partial<Config>; fetch?: typeof fetch;
    httpResolve?: Resolve; httpTransport?: Transport;
  } = {},
): Harness {
  const config: Config = { ...loadConfig({}), dbPath: ":memory:", ...opts.config };
  const db = openDb(":memory:");
  const pushes: PushRequest[] = [];
  const pushResult: Harness["pushResult"] = { current: { ok: true, status: 200 } };
  const transport: PushTransport = opts.transport ?? {
    name: "log",
    send: async (req) => {
      pushes.push(req);
      return pushResult.current;
    },
  };

  const app: Hono = createApp({
    config, db, clock: opts.clock, transport, httpResolve: opts.httpResolve, httpTransport: opts.httpTransport,
    fetch: opts.fetch ?? (async (input, init) => app.request(input as string, init)),
    sendWebhook: async ({ body, signature }) => {
      const res = await app.request("/v1/events", { method: "POST", headers: { "x-widgfred-signature": signature }, body });
      if (!res.ok) throw new Error(`webhook rejected: ${res.status}`);
    },
  });

  const req: Harness["req"] = async (method, path, { body, token, headers } = {}) =>
    app.request(path, {
      method,
      headers: {
        ...(body !== undefined && { "content-type": "application/json" }),
        ...(token && { authorization: `Bearer ${token}` }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  return { app, db, config, pushes, pushResult, req };
}

export async function pairDevice(h: Harness, overrides: Record<string, unknown> = {}) {
  const codeRes = await h.req("POST", "/v1/builder/pairing-codes");
  const { code } = (await codeRes.json()) as { code: string };
  const res = await h.req("POST", "/v1/device/pair", {
    body: { code, name: "Marcos's iPhone", model: "iPhone16,1", osVersion: "26.0", appVersion: "0.1", locale: "en-US", timeZone: "Europe/Madrid", ...overrides },
  });
  return (await res.json()) as { deviceId: string; token: string };
}

export async function createDefinition(h: Harness, templateId = "tpl_bookings_today") {
  const res = await h.req("POST", "/v1/builder/definitions", { body: { templateId } });
  return (await res.json()) as { id: string; [k: string]: unknown };
}

export async function publish(h: Harness, id: string) {
  return h.req("POST", `/v1/builder/definitions/${id}/publish`);
}

/** A paired device with a widget push token that has placed the widget (the snapshot fetch registers the instance). */
export async function placeWidget(h: Harness, definitionId: string, family = "systemSmall", tokenKind = "widget") {
  const device = await pairDevice(h);
  await h.req("POST", "/v1/device/tokens", { token: device.token, body: { kind: tokenKind, token: "aa".repeat(32), environment: "sandbox" } });
  const snap = await h.req("GET", `/v1/device/snapshots/${definitionId}?family=${family}`, { token: device.token });
  return { device, etag: snap.headers.get("etag")! };
}

/** Template published, then one device that placed it. */
export async function setupPlacedWidget(h: Harness, family = "systemSmall") {
  const def = await createDefinition(h);
  await publish(h, def.id);
  return { def, ...(await placeWidget(h, def.id, family)) };
}

export async function events(h: Harness, query = "") {
  const res = await h.req("GET", `/v1/builder/events?limit=500${query}`);
  return (await res.json()) as { type: string; deviceId?: string; detail: Record<string, any> }[];
}

export const countEvents = async (h: Harness, type: string) => (await events(h)).filter((e) => e.type === type).length;
