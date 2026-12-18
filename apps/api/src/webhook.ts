import { createHmac, timingSafeEqual } from "node:crypto";

/** Constant-time string comparison (different lengths are simply unequal). */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Value of the `X-Widgfred-Signature` header for a raw body. */
export function signBody(secret: string, rawBody: string): string {
  return `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
}

/** The HMAC covers the raw bytes, so verify before parsing the JSON. */
export function verifySignature(secret: string, rawBody: string, header: string | undefined): boolean {
  return header !== undefined && safeEqual(signBody(secret, rawBody), header);
}

/** What the web app hands to its transport: the raw body plus the header that authenticates it. */
export interface SignedWebhook {
  body: string;
  signature: string;
}
export type WebhookSender = (webhook: SignedWebhook) => Promise<void>;

/** Production sender: a real HTTP POST to the API's ingest endpoint. */
export function httpWebhookSender(publicApiUrl: string, fetchImpl: typeof fetch = fetch): WebhookSender {
  return async ({ body, signature }) => {
    const res = await fetchImpl(`${publicApiUrl}/v1/events`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-widgfred-signature": signature },
      body,
    });
    if (!res.ok) throw new Error(`webhook rejected with ${res.status}`);
  };
}
