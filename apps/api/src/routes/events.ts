import { Hono } from "hono";
import { HttpError } from "../http.ts";
import type { Services } from "../services/index.ts";
import { verifySignature } from "../webhook.ts";

/** Webhook ingest from the web app: `POST /v1/events`, HMAC-signed over the raw body. */
export function eventRoutes(s: Services) {
  const app = new Hono();

  app.post("/", async (c) => {
    const raw = await c.req.text();
    if (!verifySignature(s.config.webhookSecret, raw, c.req.header("x-widgfred-signature"))) {
      throw new HttpError(401, "invalid_signature", "X-Widgfred-Signature does not match the body");
    }
    let event: { type?: unknown; subscriptionKeys?: unknown; occurredAt?: unknown };
    try {
      event = JSON.parse(raw);
    } catch {
      throw new HttpError(400, "invalid_json", "request body must be valid JSON");
    }
    const { type, subscriptionKeys, occurredAt } = event ?? {};
    if (typeof type !== "string" || !Array.isArray(subscriptionKeys) || !subscriptionKeys.every((k) => typeof k === "string")) {
      throw new HttpError(400, "invalid_request", "expected { type: string, subscriptionKeys: string[], occurredAt?: string }");
    }
    const affected = await s.pipeline.ingest({
      type, subscriptionKeys, occurredAt: typeof occurredAt === "string" ? occurredAt : undefined,
    });
    return c.json({ affected }, 202);
  });

  return app;
}
