import { fileURLToPath } from "node:url";
import { parseSecrets, type Secret } from "./sources/secrets.ts";

export interface ApnsConfig {
  keyPath: string;
  keyId: string;
  teamId: string;
  bundleId: string;
}

export interface Config {
  port: number;
  publicApiUrl: string;
  dbPath: string;
  webhookSecret: string;
  serviceToken: string;
  webAppUrl: string;
  pushMinIntervalSeconds: number;
  /** Upper bound for one data-source call to the web app. */
  sourceTimeoutMs: number;
  /** Server-side secrets for web API sources (`WIDGFRED_SECRET_<NAME>` + `WIDGFRED_SECRET_<NAME>_HOSTS`). Values never leave the process. */
  secrets: Secret[];
  /** Dev escape hatch (`HTTP_SOURCES_ALLOW_PRIVATE=1`): web API sources may use `http:` and private addresses. */
  httpAllowPrivate: boolean;
  /** When non-empty, web API sources may only call these hosts. */
  httpAllowedHosts: string[];
  /** Response body cap for one web API source request. */
  httpMaxBytes: number;
  /** How long a web API source response is cached. */
  httpTtlSeconds: number;
  /** Present only when all four APNS_* variables are set; otherwise the log transport is used. */
  apns?: ApnsConfig;
}

const DEFAULT_DB_PATH = fileURLToPath(new URL("../data/widgfred.db", import.meta.url));

/** Fails at startup on a bad value: NaN or 0 would otherwise abort every source call with an unrelated-looking error. */
function positiveNumber(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a positive number, got "${raw}"`);
  return n;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const publicApiUrl = (env.PUBLIC_API_URL ?? "http://localhost:8787").replace(/\/+$/, "");
  const { APNS_KEY_PATH: keyPath, APNS_KEY_ID: keyId, APNS_TEAM_ID: teamId, APNS_BUNDLE_ID: bundleId } = env;
  return {
    port: Number(env.PORT ?? 8787),
    publicApiUrl,
    dbPath: env.DB_PATH || DEFAULT_DB_PATH,
    webhookSecret: env.WEBHOOK_SECRET ?? "dev-webhook-secret",
    serviceToken: env.SERVICE_TOKEN ?? "dev-service-token",
    webAppUrl: (env.WEB_APP_URL ?? `${publicApiUrl}/mock-webapp`).replace(/\/+$/, ""),
    pushMinIntervalSeconds: Number(env.PUSH_MIN_INTERVAL_SECONDS ?? 10),
    sourceTimeoutMs: positiveNumber("SOURCE_TIMEOUT_MS", env.SOURCE_TIMEOUT_MS, 5000),
    secrets: parseSecrets(env),
    httpAllowPrivate: env.HTTP_SOURCES_ALLOW_PRIVATE === "1",
    httpAllowedHosts: (env.HTTP_SOURCES_ALLOWED_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean),
    httpMaxBytes: positiveNumber("HTTP_SOURCE_MAX_BYTES", env.HTTP_SOURCE_MAX_BYTES, 1_000_000),
    httpTtlSeconds: positiveNumber("HTTP_SOURCE_TTL_SECONDS", env.HTTP_SOURCE_TTL_SECONDS, 60),
    apns: keyPath && keyId && teamId && bundleId ? { keyPath, keyId, teamId, bundleId } : undefined,
  };
}
