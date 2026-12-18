import { Hono } from "hono";
import type { Config } from "./config.ts";
import type { Db } from "./db.ts";
import { HttpError } from "./http.ts";
import { createMockWebApp } from "./mockWebApp.ts";
import type { PushTransport } from "./push/index.ts";
import { builderRoutes } from "./routes/builder.ts";
import { deviceRoutes } from "./routes/device.ts";
import { eventRoutes } from "./routes/events.ts";
import type { Resolve, Transport } from "./sources/safeFetch.ts";
import { createServices } from "./services/index.ts";
import { systemClock, type Clock } from "./types.ts";
import { httpWebhookSender, type WebhookSender } from "./webhook.ts";

/** Everything that touches the outside world can be replaced, which is what makes the API testable in-process. */
export interface AppDeps {
  config: Config;
  db: Db;
  clock?: Clock;
  /** HTTP client used to call the web app (data sources, demo proxy). */
  fetch?: typeof fetch;
  /** Replaces the APNs/log transport. */
  transport?: PushTransport;
  /** How the mock web app delivers its webhooks (default: real HTTP POST to PUBLIC_API_URL). */
  sendWebhook?: WebhookSender;
  /** Replaces DNS resolution for web API sources (tests). */
  httpResolve?: Resolve;
  /** Replaces the socket-level GET of web API sources (tests). */
  httpTransport?: Transport;
}

export function createApp(deps: AppDeps): Hono {
  const { config } = deps;
  const services = createServices({
    config, db: deps.db, clock: deps.clock ?? systemClock, fetch: deps.fetch ?? fetch, transport: deps.transport,
    httpResolve: deps.httpResolve, httpTransport: deps.httpTransport,
  });

  const app = new Hono();
  app.route("/v1/builder", builderRoutes(services));
  app.route("/v1/device", deviceRoutes(services));
  app.route("/v1/events", eventRoutes(services));
  app.route(
    "/mock-webapp",
    createMockWebApp({
      config, clock: services.clock, sendWebhook: deps.sendWebhook ?? httpWebhookSender(config.publicApiUrl),
    }),
  );

  app.notFound((c) => c.json({ error: "not_found", message: "no such endpoint" }, 404));
  app.onError((err, c) => {
    if (err instanceof HttpError) {
      return c.json(
        { error: err.code, message: err.message, ...(err.issues && { issues: err.issues }) },
        err.status,
      );
    }
    console.error(err);
    return c.json({ error: "internal", message: "unexpected server error" }, 500);
  });
  return app;
}
