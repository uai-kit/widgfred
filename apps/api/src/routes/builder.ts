import { Hono } from "hono";
import { schemas, TEMPLATES } from "@widgfred/schema";
import { DEMO_USER } from "../db.ts";
import { HttpError, isScalarRecord, readJson, zodIssuesToValidation } from "../http.ts";
import { createEvaluator } from "../resolver/bindings.ts";
import type { ScreenParams } from "../resolver/index.ts";
import { parseDefinition } from "../services/definitions.ts";
import type { Services } from "../services/index.ts";

const MAX_EVENTS = 500;

/** Builder endpoints. PoC: no auth, everything acts as the single demo user (a real build uses the web app's SSO). */
export function builderRoutes(s: Services) {
  const app = new Hono();
  const user = s.db.getUser(DEMO_USER.id)!;

  app.get("/sources", (c) =>
    c.json(s.sources.list().map(({ ref, title, description, schema, sample }) => ({ ref, title, description, schema, sample }))),
  );
  app.get("/templates", (c) => c.json(TEMPLATES));

  // Names and allowed hosts only: values never leave the server.
  app.get("/secrets", (c) => c.json(s.config.secrets.map(({ name, hosts }) => ({ name, hosts }))));

  app.post("/sources/test", async (c) => {
    const body = await readJson(c);
    if (body.id !== undefined && typeof body.id !== "string") throw new HttpError(400, "invalid_request", "`id` must be a string");
    const parsed = schemas.HttpRequest.safeParse(body.http);
    if (!parsed.success) {
      const issues = zodIssuesToValidation(parsed.error.issues).map((i) => ({ ...i, path: `/http${i.path === "/" ? "" : i.path}` }));
      throw new HttpError(400, "invalid_request", "`http` does not match the schema", issues);
    }
    const started = performance.now();
    const run = await s.httpSources.execute({
      http: parsed.data, user, now: new Date(s.clock.now()).toISOString(), basePath: "/http", bypassCache: true,
      evaluate: createEvaluator(user.locale, user.timeZone),
    });
    if (!run.ok) return c.json({ ok: false, issues: run.issues });
    // The builder user sees the body: anything that echoes a secret back is masked.
    return c.json(s.httpSources.redact({
      ok: true, status: run.status, durationMs: Math.round(performance.now() - started),
      body: run.body, bytes: run.bytes, output: run.output, issues: run.issues,
    }));
  });

  app.get("/definitions", (c) => c.json(s.definitions.list(user)));
  app.post("/definitions", async (c) => c.json(s.definitions.create(user, await readJson(c)), 201));
  app.get("/definitions/:id", (c) => c.json(s.definitions.get(user, c.req.param("id"))));
  app.put("/definitions/:id", async (c) => c.json(s.definitions.update(user, c.req.param("id"), await readJson(c))));
  app.delete("/definitions/:id", (c) => {
    s.definitions.remove(user, c.req.param("id"));
    return c.body(null, 204);
  });
  app.post("/definitions/:id/publish", async (c) => c.json(await s.definitions.publish(user, c.req.param("id"))));
  app.get("/definitions/:id/versions", (c) => c.json(s.definitions.versions(user, c.req.param("id"))));
  app.post("/definitions/:id/rollback", async (c) => {
    const { version } = await readJson(c);
    return c.json(await s.definitions.rollback(user, c.req.param("id"), version));
  });

  app.post("/preview", async (c) => {
    const body = await readJson(c);
    const data = body.data ?? "sample";
    if (data !== "sample" && data !== "live") throw new HttpError(400, "invalid_request", '`data` must be "sample" or "live"');
    // The builder previews unsaved drafts, which may not have an id yet.
    const candidate = body.definition && typeof body.definition === "object" ? { id: "preview", ...body.definition } : body.definition;
    const { definition, issues } = parseDefinition(candidate);
    if (!definition) return c.json({ snapshots: {}, screens: {}, issues, scope: {} });
    const result = await s.resolver.resolve({ definition, version: 0, user, data, screens: { params: parseScreenParams(body.screenParams) } });
    return c.json({ snapshots: result.snapshots, screens: result.screens, issues: result.issues, scope: result.scope });
  });

  app.post("/pairing-codes", (c) => c.json(s.devices.createPairingCode(user.id), 201));
  app.get("/devices", (c) => c.json(s.devices.listForBuilder(user.id)));
  app.delete("/devices/:id", (c) => {
    s.devices.revokeByBuilder(user.id, c.req.param("id"));
    return c.body(null, 204);
  });

  app.get("/events", (c) => {
    const limit = Math.min(Math.max(Number.parseInt(c.req.query("limit") ?? "100", 10) || 100, 1), MAX_EVENTS);
    return c.json(s.db.listEvents({ deviceId: c.req.query("deviceId") || undefined, limit }));
  });

  // Demo trigger: creates a booking in the mock web app, which then sends the signed webhook.
  app.post("/demo/bookings", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { guest?: unknown };
    const res = await s.fetch(`${s.config.webAppUrl}/api/hotels/${encodeURIComponent(user.defaultHotel)}/bookings`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${s.config.serviceToken}`,
        "x-acting-user": user.id,
      },
      body: JSON.stringify({ guest: typeof body.guest === "string" ? body.guest : undefined }),
    });
    if (!res.ok) throw new HttpError(502, "web_app_error", `the web app answered ${res.status}`);
    return c.json(await res.json(), 201);
  });

  // Demo trigger: publishes a story in the mock news feed, which then sends the signed `news.published` webhook.
  app.post("/demo/news", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { title?: unknown };
    const res = await s.fetch(`${s.config.webAppUrl}/api/news/top`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${s.config.serviceToken}`,
        "x-acting-user": user.id,
      },
      body: JSON.stringify({ title: typeof body.title === "string" ? body.title : undefined }),
    });
    if (!res.ok) throw new HttpError(502, "web_app_error", `the web app answered ${res.status}`);
    return c.json(await res.json(), 201);
  });

  return app;
}

/** `screenParams` is optional and best-effort: entries that aren't objects of scalars are ignored. */
function parseScreenParams(value: unknown): Record<string, ScreenParams> {
  const out: Record<string, ScreenParams> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [screen, params] of Object.entries(value)) {
    if (isScalarRecord(params)) out[screen] = params;
  }
  return out;
}
