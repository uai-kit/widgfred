import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { openDb } from "./db.ts";

const BUILDER_ORIGIN = "http://localhost:5173";

const config = loadConfig();
const root = new Hono();
root.use("*", cors({ origin: BUILDER_ORIGIN, allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"], exposeHeaders: ["ETag"] }));
root.route("/", createApp({ config, db: openDb(config.dbPath) }));

serve({ fetch: root.fetch, port: config.port }, (info) => {
  console.log(`widgfred api on http://localhost:${info.port}`);
  console.log(`push transport: ${config.apns ? "apns" : "log (APNS_* not configured)"}, db: ${config.dbPath}`);
});
