import { Hono } from "hono";
import { appHome, FAMILIES, isTapDay, STORE_ITEM_ID, TRACKER_ITEM_ID, type Family } from "@widgfred/schema";
import type { DeviceRow, PushEnvironment, PushKind } from "../db.ts";
import { HttpError, isScalarRecord, notFound, readJson } from "../http.ts";
import type { Services } from "../services/index.ts";
import { iso } from "../types.ts";

const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);

function parseFamily(v: unknown): Family {
  if (!FAMILIES.includes(v as Family)) throw new HttpError(400, "invalid_family", `family must be one of ${FAMILIES.join(", ")}`);
  return v as Family;
}

/** ETag comparison per RFC 9110: a list of tags, weak prefix ignored, `*` matches anything. */
function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header.split(",").map((t) => t.trim().replace(/^W\//, "")).some((t) => t === etag || t === "*");
}

export function deviceRoutes(s: Services) {
  const app = new Hono<{ Variables: { device: DeviceRow } }>();

  // Pairing is the only unauthenticated device call: the one-time code is the credential.
  app.post("/pair", async (c) => {
    const b = await readJson(c);
    const result = s.devices.pair({
      code: str(b.code), name: str(b.name, "iPhone"), model: str(b.model), osVersion: str(b.osVersion),
      appVersion: str(b.appVersion), locale: str(b.locale, "en-US"), timeZone: str(b.timeZone, "UTC"),
    });
    return c.json(result, 201);
  });

  app.use("*", async (c, next) => {
    const token = /^Bearer (.+)$/.exec(c.req.header("authorization") ?? "")?.[1];
    const device = token ? s.devices.authenticate(token) : undefined;
    // The app reacts to this code by wiping its cache and returning to pairing.
    if (!device) return c.json({ error: "revoked", message: "this device is unknown or was revoked" }, 401);
    c.set("device", device);
    await next();
  });

  app.get("/me", (c) => {
    const d = c.get("device");
    return c.json({ deviceId: d.id, userId: d.userId, name: d.name, pairedAt: d.pairedAt });
  });

  app.post("/tokens", async (c) => {
    const b = await readJson(c);
    if (b.kind !== "widget" && b.kind !== "apns") throw new HttpError(400, "invalid_request", 'kind must be "widget" or "apns"');
    if (b.environment !== "sandbox" && b.environment !== "production") {
      throw new HttpError(400, "invalid_request", 'environment must be "sandbox" or "production"');
    }
    if (typeof b.token !== "string" || !b.token) throw new HttpError(400, "invalid_request", "token is required");
    s.db.upsertPushToken(
      { deviceId: c.get("device").id, kind: b.kind as PushKind, token: b.token, environment: b.environment as PushEnvironment },
      iso(s.clock.now()),
    );
    return c.body(null, 204);
  });

  app.delete("/", (c) => {
    s.devices.revokeByDevice(c.get("device").id);
    return c.body(null, 204);
  });

  app.get("/definitions", (c) =>
    c.json(
      s.db.listPublished(c.get("device").userId).map(({ definitionId, version, content }) => {
        const home = appHome(content);
        const publishedAt = s.db.publishedAt(definitionId, version);
        return {
          id: definitionId,
          name: content.name,
          ...(content.description !== undefined && { description: content.description }),
          ...(content.app !== undefined && { app: content.app }),
          version,
          ...(publishedAt !== undefined && { publishedAt }),
          ...(home !== undefined && { home }),
          families: FAMILIES.filter((f) => content.families[f]),
        };
      }),
    ),
  );

  app.get("/apps/:definitionId", (c) => c.json(s.apps.info(c.get("device"), c.req.param("definitionId"))));

  app.get("/apps/:definitionId/activity", (c) => {
    const device = c.get("device");
    const definitionId = c.req.param("definitionId");
    s.apps.assertOwned(device, definitionId); // 404 first: a limit mistake says nothing about definitions that aren't yours
    const raw = c.req.query("limit");
    const limit = raw === undefined ? 50 : /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new HttpError(400, "invalid_limit", "limit must be an integer from 1 to 200");
    return c.json(s.apps.activity(device, definitionId, limit));
  });

  app.post("/instances", async (c) => {
    const b = await readJson(c);
    const family = parseFamily(b.family);
    const device = c.get("device");
    const published = typeof b.definitionId === "string" ? s.db.getPublished(b.definitionId) : undefined;
    if (!published || published.userId !== device.userId || !published.content.families[family]) throw notFound("definition");
    s.db.upsertInstance(device.id, published.definitionId, family, iso(s.clock.now()));
    return c.body(null, 204);
  });

  // "Check today": the client sends the state it wants (not a toggle), so retries and double taps are harmless.
  // `requestId` makes a retry a no-op that can be undone; `day` is the phone's day of the tap (today or yesterday).
  app.post("/checks", async (c) => {
    const invalid = () => new HttpError(400, "invalid_body", "expected { definitionId, list, item, done, requestId?, day? } with list, item and requestId matching /^[A-Za-z0-9_-]{1,64}$/, done a boolean and day as YYYY-MM-DD");
    const b: unknown = await c.req.json().catch(() => undefined);
    if (!b || typeof b !== "object" || Array.isArray(b)) throw invalid();
    const { definitionId, list, item, done, requestId, day } = b as Record<string, unknown>;
    if (typeof definitionId !== "string" || typeof done !== "boolean") throw invalid();
    if (typeof list !== "string" || !TRACKER_ITEM_ID.test(list) || typeof item !== "string" || !TRACKER_ITEM_ID.test(item)) throw invalid();
    if (requestId !== undefined && (typeof requestId !== "string" || !STORE_ITEM_ID.test(requestId))) throw invalid();
    if (day !== undefined && !isTapDay(day)) throw invalid();
    return c.json(await s.checks.set(c.get("device"), {
      definitionId, list, item, done,
      ...(requestId !== undefined && { requestId }),
      ...(day !== undefined && { day }),
    }));
  });

  // "Undo": puts back what a recorded value or check request replaced (see the undo service for the rules).
  app.post("/undo", async (c) => {
    const invalid = () => new HttpError(400, "invalid_body", "expected { definitionId, requestId } with requestId matching /^[A-Za-z0-9_-]{1,64}$/");
    const b: unknown = await c.req.json().catch(() => undefined);
    if (!b || typeof b !== "object" || Array.isArray(b)) throw invalid();
    const { definitionId, requestId } = b as Record<string, unknown>;
    if (typeof definitionId !== "string" || typeof requestId !== "string" || !STORE_ITEM_ID.test(requestId)) throw invalid();
    return c.json(await s.undo.undo(c.get("device"), { definitionId, requestId }));
  });

  // "Change a value": exactly one of `add` (a non-zero integer), `set` (an option id, or an explicit JSON `null` to
  // clear) and `today: true`. A missing `set` is not a clear, so a body without an operation is rejected.
  app.post("/values", async (c) => {
    const invalid = () => new HttpError(
      400, "invalid_body",
      'expected { definitionId, store, item, requestId?, day? } with store and item matching /^[A-Za-z0-9_-]{1,64}$/, exactly one of add (a non-zero integer), set (an option id, or null to clear) and today (true), and day as YYYY-MM-DD',
    );
    const b: unknown = await c.req.json().catch(() => undefined);
    if (!b || typeof b !== "object" || Array.isArray(b)) throw invalid();
    const body = b as Record<string, unknown>;
    const { definitionId, store, item, add, set, today, requestId, day } = body;
    if (typeof definitionId !== "string") throw invalid();
    if (typeof store !== "string" || !STORE_ITEM_ID.test(store) || typeof item !== "string" || !STORE_ITEM_ID.test(item)) throw invalid();
    if (requestId !== undefined && (typeof requestId !== "string" || !STORE_ITEM_ID.test(requestId))) throw invalid();
    if (day !== undefined && !isTapDay(day)) throw invalid();
    const ops = ["add", "set", "today"].filter((k) => Object.hasOwn(body, k) && body[k] !== undefined);
    if (ops.length !== 1) throw invalid();
    if (ops[0] === "add" && !(typeof add === "number" && Number.isSafeInteger(add) && add !== 0)) throw invalid();
    if (ops[0] === "set" && set !== null && !(typeof set === "string" && STORE_ITEM_ID.test(set))) throw invalid();
    if (ops[0] === "today" && today !== true) throw invalid();
    return c.json(await s.values.set(c.get("device"), {
      definitionId, store, item,
      ...(ops[0] === "add" && { add: add as number }),
      ...(ops[0] === "set" && { set: set as string | null }),
      ...(ops[0] === "today" && { today: true as const }),
      ...(requestId !== undefined && { requestId: requestId as string }),
      ...(day !== undefined && { day: day as string }),
    }));
  });

  app.get("/snapshots/:definitionId", async (c) => {
    const device = c.get("device");
    const definitionId = c.req.param("definitionId");
    const family = parseFamily(c.req.query("family"));
    const snapshot = await s.snapshots.forDevice(device, definitionId, family);
    if (!snapshot) throw notFound("snapshot");

    // Asking for a snapshot is how WidgetKit tells us the widget exists: register the instance implicitly.
    s.db.upsertInstance(device.id, definitionId, family, iso(s.clock.now()));
    const etag = `"${snapshot.hash}"`;
    const log = { deviceId: device.id, definitionId, family, detail: { hash: snapshot.hash, version: snapshot.version } };
    if (etagMatches(c.req.header("if-none-match"), etag)) {
      s.events.record("snapshot.not_modified", log);
      return c.body(null, 304, { ETag: etag });
    }
    s.events.record("snapshot.fetched", log);
    return c.json(snapshot, 200, { ETag: etag });
  });

  app.get("/screens/:definitionId/:screen", async (c) => {
    const device = c.get("device");
    const definitionId = c.req.param("definitionId");
    const screen = c.req.param("screen");
    const published = s.db.getPublished(definitionId);
    if (!published || published.userId !== device.userId || !Object.hasOwn(published.content.screens ?? {}, screen)) throw notFound("screen");

    let params: unknown = {};
    const raw = c.req.query("params");
    if (raw !== undefined) {
      try {
        params = JSON.parse(raw);
      } catch {
        params = undefined;
      }
    }
    if (!isScalarRecord(params)) throw new HttpError(400, "invalid_params", "`params` must be a JSON object of strings, numbers and booleans");

    const snapshot = await s.snapshots.screenForDevice(device, definitionId, screen, params);
    if (!snapshot) throw notFound("screen");
    s.events.record("screen.opened", { deviceId: device.id, definitionId, detail: { screen, params } });
    return c.json(snapshot);
  });

  return app;
}
