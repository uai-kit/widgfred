// APNs client over HTTP/2 with token-based (ES256 JWT) auth.
// ⚠ Verify the widget-push header/topic/payload names against Apple's current docs before shipping.
import { readFile } from "node:fs/promises";
import http2 from "node:http2";
import { importPKCS8, SignJWT, type CryptoKey, type KeyObject } from "jose";
import type { ApnsConfig } from "../config.ts";
import type { PushEnvironment } from "../db.ts";
import type { Clock } from "../types.ts";
import type { PushRequest, PushResult, PushTransport } from "./transport.ts";

/** Apple asks providers to reuse a token for 20–60 min; we refresh at 50. */
const JWT_TTL_MS = 50 * 60_000;
const REQUEST_TIMEOUT_MS = 10_000;

export interface ApnsHttpRequest {
  host: string;
  path: string;
  headers: Record<string, string>;
  body: string;
}
export interface ApnsHttpResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}
/** The network edge. Tests replace it with a fake instead of opening an HTTP/2 session. */
export type ApnsRequester = (req: ApnsHttpRequest) => Promise<ApnsHttpResponse>;

const HOSTS: Record<PushEnvironment, string> = {
  sandbox: "api.sandbox.push.apple.com",
  production: "api.push.apple.com",
};

export function buildApnsRequest(
  { kind, token, environment }: PushRequest, bundleId: string, jwt: string,
): ApnsHttpRequest {
  const widget = kind === "widget";
  return {
    host: HOSTS[environment],
    path: `/3/device/${token}`,
    headers: {
      authorization: `bearer ${jwt}`,
      // Widget push (iOS 26+) reloads the widget timelines directly; the silent push wakes the app,
      // which then calls WidgetCenter.reloadAllTimelines(). iOS throttles the silent one (priority 5).
      "apns-push-type": widget ? "widgets" : "background",
      "apns-topic": widget ? `${bundleId}.push-type.widgets` : bundleId,
      "apns-priority": widget ? "10" : "5",
    },
    body: JSON.stringify(widget ? { aps: { "content-changed": true } } : { aps: { "content-available": 1 } }),
  };
}

export function createApnsTransport(
  config: ApnsConfig, clock: Clock, request: ApnsRequester = http2Request,
): PushTransport {
  let key: Promise<CryptoKey | KeyObject> | undefined;
  let cached: { jwt: string; issuedAt: number } | undefined;

  async function providerToken(): Promise<string> {
    const now = clock.now();
    if (cached && now - cached.issuedAt < JWT_TTL_MS) return cached.jwt;
    // Forget a failed load so a fixed key file (path, permissions) works without a restart.
    key ??= readFile(config.keyPath, "utf8")
      .then((pem) => importPKCS8(pem, "ES256"))
      .catch((err: unknown) => {
        key = undefined;
        throw err;
      });
    const jwt = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: config.keyId })
      .setIssuer(config.teamId)
      .setIssuedAt(Math.floor(now / 1000))
      .sign(await key);
    cached = { jwt, issuedAt: now };
    return jwt;
  }

  return {
    name: "apns",
    async send(req: PushRequest): Promise<PushResult> {
      try {
        const res = await request(buildApnsRequest(req, config.bundleId, await providerToken()));
        if (res.status === 200) return { ok: true, status: 200, apnsId: String(res.headers["apns-id"] ?? "") || undefined };
        return { ok: false, status: res.status, reason: parseReason(res.body) };
      } catch (err) {
        return { ok: false, status: 0, reason: (err as Error).message };
      }
    },
  };
}

function parseReason(body: string): string {
  try {
    return (JSON.parse(body) as { reason?: string }).reason ?? "Unknown";
  } catch {
    return "Unknown";
  }
}

/** One long-lived HTTP/2 session per host; Apple wants connections reused, not opened per push. */
const sessions = new Map<string, http2.ClientHttp2Session>();

function sessionFor(host: string): http2.ClientHttp2Session {
  const existing = sessions.get(host);
  if (existing && !existing.closed && !existing.destroyed) return existing;
  const session = http2.connect(`https://${host}`);
  const forget = () => {
    if (sessions.get(host) === session) sessions.delete(host);
  };
  session.on("error", forget).on("close", forget).on("goaway", forget);
  session.unref();
  sessions.set(host, session);
  return session;
}

export const http2Request: ApnsRequester = ({ host, path, headers, body }) =>
  new Promise((resolve, reject) => {
    const stream = sessionFor(host).request({ ":method": "POST", ":path": path, ...headers });
    let status = 0;
    let responseHeaders: ApnsHttpResponse["headers"] = {};
    let data = "";
    stream.setEncoding("utf8");
    stream.setTimeout(REQUEST_TIMEOUT_MS, () => {
      stream.close(http2.constants.NGHTTP2_CANCEL);
      reject(new Error(`APNs request timed out after ${REQUEST_TIMEOUT_MS} ms`));
    });
    stream.on("response", (h) => {
      status = Number(h[":status"]);
      responseHeaders = h as ApnsHttpResponse["headers"];
    });
    stream.on("data", (chunk: string) => (data += chunk));
    stream.on("end", () => resolve({ status, headers: responseHeaders, body: data }));
    stream.on("error", reject);
    stream.end(body);
  });
