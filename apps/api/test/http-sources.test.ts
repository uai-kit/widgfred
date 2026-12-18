import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import { createResolver } from "../src/resolver/index.ts";
import { createSources } from "../src/sources/index.ts";
import {
  createGuardedLookup, createSafeFetch, isPublicAddress, type SafeFetchOptions, type Transport,
} from "../src/sources/safeFetch.ts";
import { redactSecrets } from "../src/sources/secrets.ts";
import { systemClock } from "../src/types.ts";
import { makeHarness } from "./helpers.ts";

// ───────────────────────── a local upstream ─────────────────────────

interface Seen {
  url: string;
  headers: IncomingMessage["headers"];
}
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => { s.closeAllConnections(); s.close(() => r()); })));
});

async function upstream(handler: (req: IncomingMessage, res: ServerResponse, seen: Seen[]) => void) {
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    seen.push({ url: req.url!, headers: req.headers });
    handler(req, res, seen);
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, seen };
}

const json = (res: ServerResponse, body: unknown, status = 200) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

const baseOptions: SafeFetchOptions = { allowPrivate: true, allowedHosts: [], maxBytes: 1_000_000, timeoutMs: 2000 };

// ───────────────────────── the network guard ─────────────────────────

/** A canned response, shaped like what node:http hands to the callback. */
function fakeResponse(status: number, body: string, headers: Record<string, string> = {}) {
  return Object.assign(Readable.from([Buffer.from(body)]), { statusCode: status, headers, complete: true }) as unknown as IncomingMessage;
}

describe("address guard", () => {
  it.each([
    "127.0.0.1", "127.1.2.3", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "10.0.0.5", "172.16.0.1", "172.31.255.255",
    "192.168.1.1", "169.254.169.254", "100.64.0.1", "100.127.255.255", "fc00::1", "fd12:3456::1", "fe80::1", "0.0.0.0", "::",
    "0.1.2.3", "224.0.0.1", "ff02::1", "255.255.255.255", "::ffff:10.0.0.1", "::ffff:169.254.169.254", "64:ff9b::a00:1",
  ])("refuses %s", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  // W1: IPv4 special-purpose ranges beyond the private ones
  it.each([
    "192.0.0.1", "192.0.0.255", "192.0.2.1", "198.18.0.1", "198.19.255.255", "198.51.100.7", "203.0.113.9", "240.0.0.1", "250.1.2.3",
    "255.255.255.255",
  ])("refuses the IPv4 special-purpose address %s", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  // W1: IPv6 is an allowlist (global unicast 2000::/3) minus Teredo, documentation and 6to4
  it.each([
    "2001::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "2001:db8::1", "2001:db8:ffff::1", "2002::1", "2002:808:808::1", "2002:7f00:1::1",
    "64:ff9b::808:808", "64:ff9b:1::1", "64:ff9b:1:ffff::1", "::ffff:8.8.8.8", "::ffff:0:0", "::ffff:0:8.8.8.8", "::ffff:0:808:808",
    "::8.8.8.8", "100::1", "4000::1", "3fff::1", "1::1", "fec0::1", "febf::1", "ff00::1",
  ])("refuses the IPv6 address %s", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(["93.184.216.34", "8.8.8.8", "1.1.1.1", "172.15.0.1", "172.32.0.1", "100.63.0.1", "100.128.0.1", "192.0.1.1", "198.17.0.1", "198.20.0.1",
    "203.0.114.1", "2606:4700:4700::1111", "2a00:1450:4001:81b::200e", "2001:4860:4860::8888", "2001:1::1", "2001:db9::1", "2003::1", "3ffe::1"])(
    "accepts %s", (address) => {
      expect(isPublicAddress(address)).toBe(true);
    },
  );

  it("refuses what is not an address", () => {
    expect(isPublicAddress("example.com")).toBe(false);
  });

  it("the lookup hook passes public answers through and refuses a mixed answer", async () => {
    const answer = (addresses: string[]) =>
      new Promise<unknown>((resolve) => {
        const lookup = createGuardedLookup(async () => addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })), false);
        lookup("x.test", { all: true }, (err, result) => resolve(err ?? result));
      });
    expect(await answer(["93.184.216.34"])).toEqual([{ address: "93.184.216.34", family: 4 }]);
    // W2: the message names the host the user typed, never the address it resolved to
    expect(await answer(["93.184.216.34", "10.0.0.5"])).toMatchObject({ message: "could not reach x.test: it doesn't resolve to a public address" });
  });
});

describe("guarded client: refusals", () => {
  const refused = (opts: Partial<SafeFetchOptions> = {}) => {
    const calls: URL[] = [];
    const transport: Transport = async (url) => { calls.push(url); return fakeResponse(200, "{}"); };
    return { calls, fetch: createSafeFetch({ ...baseOptions, allowPrivate: false, transport, ...opts }) };
  };

  it.each([
    "https://127.0.0.1/", "https://[::1]/", "https://[::ffff:127.0.0.1]/", "https://10.1.2.3/", "https://172.16.0.9/",
    "https://192.168.0.1/", "https://169.254.169.254/latest/meta-data", "https://100.64.1.1/", "https://[fc00::1]/", "https://[fe80::1]/",
    "https://0.0.0.0/", "https://2130706433/", "https://0x7f.1/",
  ])("sends nothing to %s", async (url) => {
    const { calls, fetch } = refused();
    await expect(fetch(url, {})).rejects.toThrow(/^blocked: .* is a private address$/);
    expect(calls).toEqual([]);
  });

  it("refuses localhost by name", async () => {
    const { calls, fetch } = refused();
    await expect(fetch("https://localhost/x", {})).rejects.toThrow("blocked: localhost is not allowed");
    await expect(fetch("https://app.localhost./x", {})).rejects.toThrow(/blocked/);
    expect(calls).toEqual([]);
  });

  it("refuses http: unless private access is allowed", async () => {
    const { calls, fetch } = refused();
    await expect(fetch("http://api.example.com/", {})).rejects.toThrow("blocked: only https URLs are allowed");
    expect(calls).toEqual([]);
  });

  it("refuses a host that isn't in the allowlist", async () => {
    const { calls, fetch } = refused({ allowedHosts: ["api.example.com"] });
    await expect(fetch("https://evil.example.org/", {})).rejects.toThrow("blocked: evil.example.org is not in the allowed hosts");
    expect(calls).toEqual([]);
    await expect(fetch("https://api.example.com/", {})).resolves.toMatchObject({ status: 200 });
  });

  it("refuses a name that resolves to a private address (DNS rebinding), at connect time", async () => {
    // The real transport: Node calls our lookup hook while connecting, so nothing is sent.
    const resolve = async () => [{ address: "10.0.0.5", family: 4 }];
    const fetch = createSafeFetch({ ...baseOptions, allowPrivate: false, resolve });
    const err = await fetch("https://rebind.test/", {}).catch((e: Error) => e);
    expect((err as Error).message).toBe("could not reach rebind.test: it doesn't resolve to a public address");
    expect((err as Error).message).not.toContain("10.0.0.5");
  });

  it("refuses a redirect to a private address", async () => {
    const hops: string[] = [];
    const transport: Transport = async (url) => {
      hops.push(url.href);
      return fakeResponse(302, "", { location: "https://10.0.0.5/admin" });
    };
    const fetch = createSafeFetch({ ...baseOptions, allowPrivate: false, transport });
    await expect(fetch("https://api.example.com/", {})).rejects.toThrow("blocked: 10.0.0.5 is a private address");
    expect(hops).toEqual(["https://api.example.com/"]);
  });

  it("refuses a redirect to http:, to a host outside the allowlist and one with credentials", async () => {
    const to = (location: string, allowedHosts: string[] = []) =>
      createSafeFetch({ ...baseOptions, allowPrivate: false, allowedHosts, transport: async () => fakeResponse(301, "", { location }) });
    await expect(to("http://api.example.com/")("https://api.example.com/", {})).rejects.toThrow(/only https/);
    await expect(to("https://other.example.org/", ["api.example.com"])("https://api.example.com/", {})).rejects.toThrow(/not in the allowed hosts/);
    await expect(to("https://u:p@api.example.com/")("https://api.example.com/", {})).rejects.toThrow(/credentials/);
  });

  it("accepts a public host and sends the fixed headers", async () => {
    let sent: Record<string, string> = {};
    const transport: Transport = async (_url, init) => {
      sent = init.headers;
      return fakeResponse(200, '{"ok":true}');
    };
    const fetch = createSafeFetch({ ...baseOptions, allowPrivate: false, transport });
    await expect(fetch("https://api.example.com/x", { "X-Thing": "1" })).resolves.toEqual({ status: 200, body: { ok: true }, bytes: 11 });
    expect(sent).toEqual({ accept: "application/json", "user-agent": "widgfred-poc", "x-thing": "1" });
  });

  // B2: no header that was authored may follow a cross-host redirect (only Accept and User-Agent survive)
  it("drops every authored header when a redirect changes host, keeps them on the same host", async () => {
    const seen: Record<string, string>[] = [];
    const locations = ["https://api.example.com/v2", "https://cdn.example.net/data"];
    const transport: Transport = async (_url, init) => {
      seen.push(init.headers);
      const next = locations.shift();
      return next ? fakeResponse(302, "", { location: next }) : fakeResponse(200, "[]");
    };
    const fetch = createSafeFetch({ ...baseOptions, allowPrivate: false, transport });
    await fetch("https://api.example.com/v1", { Authorization: "Bearer x", "X-Api-Key": "k", "X-Plain": "p", "User-Agent": "mine" });
    expect(Object.keys(seen[0]!)).toEqual(expect.arrayContaining(["authorization", "x-api-key", "x-plain"]));
    expect(Object.keys(seen[1]!)).toEqual(expect.arrayContaining(["authorization", "x-api-key", "x-plain"])); // same host
    expect(seen[2]).toEqual({ accept: "application/json", "user-agent": "widgfred-poc" });
  });
});

describe("guarded client: limits (real sockets, private access allowed)", () => {
  it("times out after the overall deadline", async () => {
    const { base } = await upstream(() => { /* never answers */ });
    const fetch = createSafeFetch({ ...baseOptions, timeoutMs: 150 });
    await expect(fetch(`${base}/slow`, {})).rejects.toThrow("timed out after 150 ms");
  });

  it("times out on a body that never ends", async () => {
    const { base } = await upstream((_req, res) => { res.writeHead(200); res.write("[1,"); });
    const fetch = createSafeFetch({ ...baseOptions, timeoutMs: 150 });
    await expect(fetch(`${base}/drip`, {})).rejects.toThrow("timed out after 150 ms");
  });

  it("stops reading an oversize body (declared or streamed)", async () => {
    const { base } = await upstream((req, res) => {
      if (req.url === "/declared") return json(res, { pad: "x".repeat(500) });
      res.writeHead(200); // chunked: no content-length
      const chunk = "x".repeat(200);
      res.write(`{"pad":"`);
      for (let i = 0; i < 20; i++) res.write(chunk);
      res.end(`"}`);
    });
    const fetch = createSafeFetch({ ...baseOptions, maxBytes: 300 });
    await expect(fetch(`${base}/declared`, {})).rejects.toThrow("response larger than 300 bytes");
    await expect(fetch(`${base}/streamed`, {})).rejects.toThrow("response larger than 300 bytes");
  });

  it("accepts a body exactly at the cap", async () => {
    const { base } = await upstream((_req, res) => json(res, [1]));
    await expect(createSafeFetch({ ...baseOptions, maxBytes: 3 })(`${base}/`, {})).resolves.toMatchObject({ body: [1], bytes: 3 });
  });

  it("only accepts 2xx", async () => {
    const { base } = await upstream((_req, res) => json(res, { error: "down" }, 503));
    await expect(createSafeFetch(baseOptions)(`${base}/`, {})).rejects.toThrow("upstream answered 503");
  });

  it("rejects a body that isn't JSON", async () => {
    const { base } = await upstream((_req, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end("<html>"); });
    await expect(createSafeFetch(baseOptions)(`${base}/`, {})).rejects.toThrow("response is not JSON");
  });

  it("follows up to 3 redirects and fails on the 4th", async () => {
    const { base } = await upstream((req, res) => {
      const n = Number(new URL(req.url!, "http://x").searchParams.get("n") ?? 0);
      const limit = Number(new URL(req.url!, "http://x").searchParams.get("limit"));
      if (n < limit) { res.writeHead(302, { location: `/r?n=${n + 1}&limit=${limit}` }); return void res.end(); }
      json(res, { arrivedAfter: n });
    });
    const fetch = createSafeFetch(baseOptions);
    await expect(fetch(`${base}/r?n=0&limit=3`, {})).resolves.toMatchObject({ body: { arrivedAfter: 3 } });
    await expect(fetch(`${base}/r?n=0&limit=4`, {})).rejects.toThrow("more than 3 redirects");
  });

  it("sends GET with Accept and User-Agent, plus the authored headers (which may override)", async () => {
    const { base, seen } = await upstream((_req, res) => json(res, {}));
    await createSafeFetch(baseOptions)(`${base}/p`, { "X-Custom": "yes", "user-agent": "mine" });
    expect(seen[0]!.headers).toMatchObject({ accept: "application/json", "user-agent": "mine", "x-custom": "yes" });
  });

  // W2: connection errors name the host, not the socket code or address
  it("reports a refused connection as `could not connect to <hostname>`", async () => {
    const { base } = await upstream((_req, res) => json(res, {}));
    const closed = base.replace(/:\d+$/, ":1");
    await expect(createSafeFetch(baseOptions)(`${closed}/`, {})).rejects.toThrow(/^could not connect to 127\.0\.0\.1$/);
  });

  it("reports a transport failure without its code", async () => {
    const transport: Transport = async () => { throw Object.assign(new Error("connect ECONNRESET 93.184.216.34:443"), { code: "ECONNRESET" }); };
    const err = await createSafeFetch({ ...baseOptions, allowPrivate: false, transport })("https://api.example.com/", {}).catch((e: Error) => e);
    expect((err as Error).message).toBe("could not connect to api.example.com");
  });
});

// ───────────────────────── resolver and secrets ─────────────────────────

const SECRET = "sk-live-4f9a7c1e2b";
const secrets = [{ name: "API_KEY", value: SECRET, hosts: ["127.0.0.1"] }];

function definition(http: Record<string, unknown>, extra: Record<string, unknown> = {}, refreshMode = "interval") {
  return {
    schemaVersion: 1, id: "wd_http", name: "Web API",
    dataSources: [{ id: "w", http, ...extra }],
    refresh: { mode: refreshMode, minIntervalMinutes: 15, fallbackIntervalMinutes: 30 },
    families: { systemSmall: { root: { type: "Text", text: "{{ $string(w.v) }}" } } },
  };
}

async function preview(h: ReturnType<typeof makeHarness>, def: unknown, data: "sample" | "live" = "live") {
  const res = await h.req("POST", "/v1/builder/preview", { body: { definition: def, data } });
  expect(res.status).toBe(200);
  return (await res.json()) as { issues: { level: string; path: string; message: string }[]; snapshots: Record<string, any>; scope: Record<string, any> };
}

const errors = (r: { issues: { level: string }[] }) => r.issues.filter((i) => i.level === "error");

describe("resolver: web API sources", () => {
  it("URL-encodes interpolations in the URL, splices header values as text, and applies the transform", async () => {
    const { base, seen } = await upstream((_req, res) => json(res, { a: { b: 5 } }));
    const h = makeHarness({ config: { httpAllowPrivate: true } });
    const result = await preview(h, definition({
      url: `${base}/q?name={{ 'a b&c/é' }}&u={{ user.id }}&fixed=1 2`,
      headers: { "X-Who": "{{ user.name }} / {{ 'a b' }}", "X-Literal": "plain" },
      transform: "{ 'v': a.b }",
    }));
    expect(errors(result)).toEqual([]);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe("/q?name=a%20b%26c%2F%C3%A9&u=demo-user&fixed=1%202");
    expect(seen[0]!.headers["x-who"]).toMatch(/ \/ a b$/);
    expect(seen[0]!.headers["x-literal"]).toBe("plain");
    expect(result.scope.w).toEqual({ v: 5 });
    expect(result.snapshots.systemSmall.root.text).toBe("5");
  });

  it("puts the body in scope when there is no transform", async () => {
    const { base } = await upstream((_req, res) => json(res, { v: 1, list: [1, 2] }));
    const h = makeHarness({ config: { httpAllowPrivate: true } });
    expect((await preview(h, definition({ url: `${base}/` }))).scope.w).toEqual({ v: 1, list: [1, 2] });
  });

  it("transform has $ = body and no secrets in scope", async () => {
    const { base } = await upstream((_req, res) => json(res, [{ n: 1 }, { n: 2 }]));
    const h = makeHarness({ config: { httpAllowPrivate: true, secrets } });
    const r = await preview(h, definition({
      url: `${base}/`, headers: { "X-K": "{{ secrets.API_KEY }}" }, transform: "{ 'v': $sum($.n), 'leak': $exists(secrets), 'k': $[0].n }",
    }));
    expect(r.scope.w).toEqual({ v: 3, leak: false, k: 1 });
  });

  it("sample mode uses `sample` (through the transform) and makes no request", async () => {
    const { base, seen } = await upstream((_req, res) => json(res, { a: { b: 5 } }));
    const h = makeHarness({ config: { httpAllowPrivate: true } });
    const r = await preview(h, definition({ url: `${base}/`, transform: "{ 'v': a.b }" }, { sample: { a: { b: 7 } } }), "sample");
    expect(errors(r)).toEqual([]);
    expect(r.scope.w).toEqual({ v: 7 });
    expect(seen).toEqual([]);
  });

  it("sample mode without a sample fetches live; live mode ignores the sample", async () => {
    const { base, seen } = await upstream((_req, res) => json(res, { v: 1 }));
    const h = makeHarness({ config: { httpAllowPrivate: true } });
    expect((await preview(h, definition({ url: `${base}/a` }), "sample")).scope.w).toEqual({ v: 1 });
    expect((await preview(h, definition({ url: `${base}/b` }, { sample: { v: 9 } }), "live")).scope.w).toEqual({ v: 1 });
    expect(seen.map((s) => s.url)).toEqual(["/a", "/b"]);
  });

  it("a transform error is an issue at /dataSources/<i>/http/transform and yields no snapshot", async () => {
    const { base } = await upstream((_req, res) => json(res, { a: 1 }));
    const h = makeHarness({ config: { httpAllowPrivate: true } });
    const r = await preview(h, definition({ url: `${base}/`, transform: "$nope(" }));
    expect(r.issues).toContainEqual(expect.objectContaining({ level: "error", path: "/dataSources/0/http/transform" }));
    expect(r.snapshots).toEqual({});
  });

  it("request errors are issues at /dataSources/<i>/http/url and keep the previous snapshot", async () => {
    const { base } = await upstream((_req, res) => json(res, {}, 503));
    const h = makeHarness({ config: { httpAllowPrivate: true } });
    const r = await preview(h, definition({ url: `${base}/` }));
    expect(r.issues).toContainEqual({ level: "error", path: "/dataSources/0/http/url", message: "upstream answered 503" });
    expect(r.snapshots).toEqual({});
  });

  it("refuses private addresses by default (no flag), without sending anything", async () => {
    const { base, seen } = await upstream((_req, res) => json(res, {}));
    const h = makeHarness();
    const r = await preview(h, definition({ url: `${base}/` }));
    expect(r.issues).toContainEqual(expect.objectContaining({ path: "/dataSources/0/http/url", message: "blocked: only https URLs are allowed" }));
    expect(seen).toEqual([]);
  });

  it("an injected resolver is honoured (rebinding through the whole stack)", async () => {
    const h = makeHarness({ httpResolve: async () => [{ address: "192.168.1.10", family: 4 }] });
    const r = await preview(h, definition({ url: "https://rebind.test/x" }));
    expect(r.issues).toContainEqual(expect.objectContaining({ path: "/dataSources/0/http/url", message: "could not reach rebind.test: it doesn't resolve to a public address" }));
    expect(JSON.stringify(r)).not.toContain("192.168.1.10");
  });

  it("coalesces concurrent identical requests and caches within the TTL", async () => {
    const { base, seen } = await upstream((_req, res) => setTimeout(() => json(res, { v: 1 }), 80));
    const h = makeHarness({ config: { httpAllowPrivate: true } });
    const def = definition({ url: `${base}/c?x={{ user.id }}` });
    await Promise.all([preview(h, def), preview(h, def)]);
    expect(seen).toHaveLength(1);
    await preview(h, def);
    expect(seen).toHaveLength(1);
    await preview(h, definition({ url: `${base}/c?x=other` }));
    expect(seen).toHaveLength(2);
  });

  it("a failed request is not cached", async () => {
    let fail = true;
    const { base, seen } = await upstream((_req, res) => json(res, { v: 1 }, fail ? 500 : 200));
    const h = makeHarness({ config: { httpAllowPrivate: true } });
    expect(errors(await preview(h, definition({ url: `${base}/` })))).toHaveLength(1);
    fail = false;
    expect(errors(await preview(h, definition({ url: `${base}/` })))).toEqual([]);
    expect(seen).toHaveLength(2);
  });

  it("warns on /refresh/mode when a push widget has a web API source", async () => {
    const h = makeHarness({ config: { httpAllowPrivate: true } });
    const warn = (r: Awaited<ReturnType<typeof preview>>) => r.issues.filter((i) => i.path === "/refresh/mode");
    const push = await preview(h, definition({ url: "https://x.test/" }, { sample: { v: 1 } }, "push"), "sample");
    expect(warn(push)).toEqual([{ level: "warning", path: "/refresh/mode", message: "web API sources don't signal changes; this widget updates every 30 minutes" }]);
    expect(warn(await preview(h, definition({ url: "https://x.test/" }, { sample: { v: 1 } }, "interval"), "sample"))).toEqual([]);
    expect(warn(await preview(h, definition({ url: "https://x.test/" }, { sample: { v: 1 } }, "both"), "sample"))).toEqual([]);
  });

  it("registered sources work next to web API sources and contribute their subscription keys; web API sources contribute none", async () => {
    const h = makeHarness();
    const sources = createSources({
      webAppUrl: h.config.webAppUrl, serviceToken: "t", timeoutMs: 1000, fetch: (i: any, init: any) => h.app.request(i, init) as any, clock: systemClock,
    });
    const resolver = createResolver({ sources, clock: systemClock });
    const user = h.db.getUser("demo-user")!;
    const def = {
      ...definition({ url: "https://x.test/" }, { sample: { v: 2 } }),
      dataSources: [{ id: "news", ref: "ds_news_top", params: { section: "top" } }, { id: "w", http: { url: "https://x.test/" }, sample: { v: 2 } }],
    } as any;
    expect(await resolver.subscriptionKeys(def, user)).toEqual(["news:top"]);
    const out = await resolver.resolve({ definition: def, version: 1, user, data: "sample" });
    expect(errors(out)).toEqual([]);
    expect(out.scope.w).toEqual({ v: 2 });
    expect((out.scope.news as any).items.length).toBeGreaterThan(0);
  });
});

describe("secrets", () => {
  const withSecret = (extra: Record<string, unknown> = {}) => makeHarness({ config: { httpAllowPrivate: true, secrets, ...extra } });
  const noLeak = (value: unknown) => expect(JSON.stringify(value)).not.toContain(SECRET);

  it("sends a referenced secret in a header to an allowed host", async () => {
    const { base, seen } = await upstream((_req, res) => json(res, { v: 1 }));
    const h = withSecret();
    const r = await preview(h, definition({ url: `${base}/`, headers: { Authorization: "Bearer {{ secrets.API_KEY }}" } }));
    expect(errors(r)).toEqual([]);
    expect(seen[0]!.headers.authorization).toBe(`Bearer ${SECRET}`);
    noLeak(r);
  });

  it("sends a secret in the URL, URL-encoded", async () => {
    const { base, seen } = await upstream((_req, res) => json(res, { v: 1 }));
    const h = makeHarness({ config: { httpAllowPrivate: true, secrets: [{ name: "KEY", value: "a b/c", hosts: ["127.0.0.1"] }] } });
    await preview(h, definition({ url: `${base}/?key={{ secrets.KEY }}` }));
    expect(seen[0]!.url).toBe("/?key=a%20b%2Fc");
  });

  it("sends no request when the host isn't listed for the secret, and says nothing about the value", async () => {
    const { base, seen } = await upstream((_req, res) => json(res, {}));
    const h = withSecret({ secrets: [{ name: "API_KEY", value: SECRET, hosts: ["api.example.com"] }] });
    const r = await preview(h, definition({ url: `${base}/`, headers: { "X-K": "{{ secrets.API_KEY }}" } }));
    expect(r.issues).toContainEqual(expect.objectContaining({ level: "error", path: "/dataSources/0/http/headers/X-K", message: expect.stringContaining("API_KEY") }));
    expect(seen).toEqual([]);
    noLeak(r);
  });

  it("redacts a secret value even where it leaks into a message (a secret used as a host name)", async () => {
    const h = makeHarness({ config: { httpAllowPrivate: true, secrets: [{ name: "API_KEY", value: SECRET, hosts: ["api.example.com"] }] } });
    const r = await preview(h, definition({ url: "https://{{ secrets.API_KEY }}.evil.test/" }));
    expect(errors(r).length).toBeGreaterThan(0);
    noLeak(r);
  });

  it.each([
    ["$keys(secrets)", "{{ $keys(secrets) }}"],
    ["secrets[\"API_KEY\"]", "{{ secrets[\"API_KEY\"] }}"],
    ["$$.secrets.API_KEY", "{{ $$.secrets.API_KEY }}"],
    ["bare secrets", "{{ secrets }}"],
    ["a path under a secret", "{{ secrets.API_KEY.x }}"],
    ["a quoted field name", "{{ `secrets`.API_KEY }}"],
    ["a secret hidden after a valid one", "{{ secrets.API_KEY & $keys(secrets) }}"],
  ])("rejects %s and sends no request", async (_name, template) => {
    const { base, seen } = await upstream((_req, res) => json(res, {}));
    const h = withSecret();
    for (const http of [
      { url: `${base}/?x=${template}` },
      { url: `${base}/`, headers: { "X-K": template } },
    ]) {
      const r = await preview(h, definition(http));
      expect(errors(r)).toContainEqual(expect.objectContaining({ message: expect.stringContaining("secrets") }));
      noLeak(r);
    }
    expect(seen).toEqual([]);
  });

  it("rejects an unknown secret and sends no request", async () => {
    const { base, seen } = await upstream((_req, res) => json(res, {}));
    const r = await preview(withSecret(), definition({ url: `${base}/`, headers: { "X-K": "{{ secrets.NOPE }}" } }));
    expect(r.issues).toContainEqual({ level: "error", path: "/dataSources/0/http/headers/X-K", message: 'unknown secret "NOPE"' });
    expect(seen).toEqual([]);
  });

  it("does not need secrets in sample mode", async () => {
    const h = makeHarness();
    const r = await preview(h, definition({ url: "https://x.test/", headers: { "X-K": "{{ secrets.NOPE }}" } }, { sample: { v: 3 } }), "sample");
    expect(errors(r)).toEqual([]);
  });

  it("fails loadConfig at startup for WIDGFRED_SECRET_X without WIDGFRED_SECRET_X_HOSTS", () => {
    expect(() => loadConfig({ WIDGFRED_SECRET_X: "value-123" })).toThrow(/WIDGFRED_SECRET_X_HOSTS/);
    expect(() => loadConfig({ WIDGFRED_SECRET_X: "value-123", WIDGFRED_SECRET_X_HOSTS: " , " })).toThrow(/WIDGFRED_SECRET_X_HOSTS/);
  });

  it("parses secrets and hosts from the environment", () => {
    const config = loadConfig({
      WIDGFRED_SECRET_OPENWEATHER_KEY: "abc12345", WIDGFRED_SECRET_OPENWEATHER_KEY_HOSTS: "API.openweathermap.org, b.example.com",
      WIDGFRED_SECRET_EMPTY: "",
    });
    expect(config.secrets).toEqual([{ name: "OPENWEATHER_KEY", value: "abc12345", hosts: ["api.openweathermap.org", "b.example.com"] }]);
    expect(loadConfig({}).secrets).toEqual([]);
  });

  // W5: plain SECRET_* variables are not ours (SECRET_KEY_BASE is common) and must not abort startup
  it("ignores plain SECRET_* variables, with or without hosts", () => {
    expect(loadConfig({ SECRET_KEY_BASE: "0123456789abcdef" }).secrets).toEqual([]);
    expect(loadConfig({ SECRET_X: "v", SECRET_X_HOSTS: "a.com" }).secrets).toEqual([]);
  });

  // W3: a short value would mangle unrelated text when redacted
  it("fails loadConfig for a secret value shorter than 8 characters, without printing the value", () => {
    const env = { WIDGFRED_SECRET_SHORT: "abc1234", WIDGFRED_SECRET_SHORT_HOSTS: "a.com" };
    expect(() => loadConfig(env)).toThrow(/WIDGFRED_SECRET_SHORT.*at least 8 characters/);
    expect(() => loadConfig(env)).not.toThrow(/abc1234/);
    expect(loadConfig({ ...env, WIDGFRED_SECRET_SHORT: "abc12345" }).secrets).toHaveLength(1);
  });

  it("redactSecrets masks values and substrings, deeply, and leaves the input alone", () => {
    const input = { a: `Bearer ${SECRET}`, n: [1, { [SECRET]: `x${SECRET}y${SECRET}` }], ok: true };
    expect(redactSecrets(input, secrets)).toEqual({ a: "Bearer ‹secret›", n: [1, { "‹secret›": "x‹secret›y‹secret›" }], ok: true });
    expect(input.a).toContain(SECRET);
  });

  it("redactSecrets also masks the encodeURIComponent and encodeURI forms", () => {
    const value = "sk live/4f9a+7c1e?x";
    const s = [{ name: "K", value, hosts: ["a.com"] }];
    const input = [value, encodeURIComponent(value), encodeURI(value)];
    expect(redactSecrets(input, s)).toEqual(["‹secret›", "‹secret›", "‹secret›"]);
  });
});

describe("config for web API sources", () => {
  it("has defaults and validates the numbers", () => {
    const c = loadConfig({});
    expect(c).toMatchObject({ httpAllowPrivate: false, httpAllowedHosts: [], httpMaxBytes: 1_000_000, httpTtlSeconds: 60 });
    expect(loadConfig({ HTTP_SOURCES_ALLOW_PRIVATE: "1", HTTP_SOURCES_ALLOWED_HOSTS: "A.com, b.org" })).toMatchObject({
      httpAllowPrivate: true, httpAllowedHosts: ["a.com", "b.org"],
    });
    expect(() => loadConfig({ HTTP_SOURCE_MAX_BYTES: "0" })).toThrow(/HTTP_SOURCE_MAX_BYTES/);
    expect(() => loadConfig({ HTTP_SOURCE_TTL_SECONDS: "abc" })).toThrow(/HTTP_SOURCE_TTL_SECONDS/);
  });
});

// ───────────────────────── endpoints ─────────────────────────

describe("builder endpoints", () => {
  it("GET /secrets lists names and hosts, never values", async () => {
    const h = makeHarness({ config: { secrets: [...secrets, { name: "OTHER", value: "zzz-other", hosts: ["a.com", "b.com"] }] } });
    const res = await h.req("GET", "/v1/builder/secrets");
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual([{ name: "API_KEY", hosts: ["127.0.0.1"] }, { name: "OTHER", hosts: ["a.com", "b.com"] }]);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain("zzz-other");
  });

  it("POST /sources/test returns status, timing, redacted body, size and the transformed output", async () => {
    const { base, seen } = await upstream((req, res) => json(res, { echoed: req.headers.authorization, items: [1, 2, 3] }));
    const h = makeHarness({ config: { httpAllowPrivate: true, secrets } });
    const http = { url: `${base}/t`, headers: { Authorization: "Bearer {{ secrets.API_KEY }}" }, transform: "{ 'again': echoed, 'n': $count(items) }" };
    const res = await h.req("POST", "/v1/builder/sources/test", { body: { id: "weather", http } });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(SECRET);
    const body = JSON.parse(text);
    expect(body).toMatchObject({
      ok: true, status: 200, issues: [],
      body: { echoed: "Bearer ‹secret›", items: [1, 2, 3] }, output: { again: "Bearer ‹secret›", n: 3 },
    });
    expect(body.durationMs).toBeGreaterThanOrEqual(0);
    expect(body.bytes).toBe(JSON.stringify({ echoed: `Bearer ${SECRET}`, items: [1, 2, 3] }).length);

    // bypasses the cache
    await h.req("POST", "/v1/builder/sources/test", { body: { http } });
    expect(seen).toHaveLength(2);
  });

  it("POST /sources/test: no transform → output is the body; a transform error keeps ok with the issue", async () => {
    const { base } = await upstream((_req, res) => json(res, { a: 1 }));
    const h = makeHarness({ config: { httpAllowPrivate: true } });
    const plain = await (await h.req("POST", "/v1/builder/sources/test", { body: { http: { url: `${base}/` } } })).json() as any;
    expect(plain).toMatchObject({ ok: true, output: { a: 1 }, body: { a: 1 } });
    const bad = await (await h.req("POST", "/v1/builder/sources/test", { body: { http: { url: `${base}/`, transform: "$nope(" } } })).json() as any;
    expect(bad).toMatchObject({ ok: true, body: { a: 1 } });
    expect(bad.issues).toContainEqual(expect.objectContaining({ level: "error", path: "/http/transform" }));
  });

  it("POST /sources/test: request failures answer 200 { ok: false, issues } at /http/url", async () => {
    const { base } = await upstream((_req, res) => json(res, {}, 503));
    const h = makeHarness({ config: { httpAllowPrivate: true } });
    const res = await h.req("POST", "/v1/builder/sources/test", { body: { http: { url: `${base}/` } } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: false, issues: [{ level: "error", path: "/http/url", message: "upstream answered 503" }] });
    const blocked = await (await makeHarness().req("POST", "/v1/builder/sources/test", { body: { http: { url: "https://10.0.0.5/" } } })).json() as any;
    expect(blocked).toEqual({ ok: false, issues: [{ level: "error", path: "/http/url", message: "blocked: 10.0.0.5 is a private address" }] });
  });

  it("POST /sources/test: refuses a secret for a host that isn't listed, in the test too", async () => {
    const { base, seen } = await upstream((_req, res) => json(res, {}));
    const h = makeHarness({ config: { httpAllowPrivate: true, secrets: [{ name: "API_KEY", value: SECRET, hosts: ["other.com"] }] } });
    const res = await h.req("POST", "/v1/builder/sources/test", { body: { http: { url: `${base}/`, headers: { "X-K": "{{ secrets.API_KEY }}" } } } });
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ ok: false });
    expect(text).not.toContain(SECRET);
    expect(seen).toEqual([]);
  });

  it.each([
    ["a non-http URL", { http: { url: "ftp://x.test/" } }, "/http/url"],
    ["an unknown field", { http: { url: "https://x.test/", method: "POST" } }, "/http"],
    ["too many headers", { http: { url: "https://x.test/", headers: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`H${i}`, "v"])) } }, "/http/headers"],
    ["no http", {}, "/http"],
  ])("POST /sources/test answers 400 with issues for %s", async (_name, body, path) => {
    const res = await makeHarness().req("POST", "/v1/builder/sources/test", { body });
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: string; issues: { path: string }[] };
    expect(json.error).toBe("invalid_request");
    expect(json.issues.some((i) => i.path.startsWith(path))).toBe(true);
  });
});

// ───────────────────────── revise round 1 ─────────────────────────

describe("secrets: redaction on every resolve path (B1)", () => {
  const KEY = "sk live/4f9a+7c1e2b"; // has characters that differ between the raw, encodeURIComponent and encodeURI forms
  const forms = [KEY, encodeURIComponent(KEY), encodeURI(KEY)];
  const keySecrets = [{ name: "K", value: KEY, hosts: ["127.0.0.1"] }];
  const noForms = (value: unknown) => {
    const text = JSON.stringify(value);
    for (const f of forms) expect(text).not.toContain(f);
  };
  // Echoes what it received: the header value (raw), the request line (query is encoded) and the value split in two halves.
  const echo = (req: IncomingMessage, res: ServerResponse) =>
    json(res, { headers: req.headers, url: req.url, a: KEY.slice(0, 5), b: KEY.slice(5), v: 1 });
  const http = (base: string, extra: Record<string, unknown> = {}) => ({
    url: `${base}/e?k={{ secrets.K }}`, headers: { "X-K": "{{ secrets.K }}" }, ...extra,
  });

  it("preview does not return an echoed secret, in any form, in scope, issues or snapshots", async () => {
    const { base, seen } = await upstream(echo);
    const h = makeHarness({ config: { httpAllowPrivate: true, secrets: keySecrets } });
    const def = definition(http(base));
    (def.families.systemSmall.root as any).text = "{{ $string(w) }}"; // binds the echo into the snapshot
    const r = await preview(h, def);
    expect(seen[0]!.headers["x-k"]).toBe(KEY); // the secret did reach the upstream
    expect(seen[0]!.url).toBe(`/e?k=${encodeURIComponent(KEY)}`);
    noForms(r);
    expect(r.scope.w.headers["x-k"]).toBe("‹secret›");
    expect(r.snapshots.systemSmall.root.text).toContain("‹secret›");
  });

  it("redacts the transformed output too (a transform that glues halves back together)", async () => {
    const { base } = await upstream(echo);
    const h = makeHarness({ config: { httpAllowPrivate: true, secrets: keySecrets } });
    const r = await preview(h, definition(http(base, { transform: "{ 'v': a & b, 'u': url }" })));
    noForms(r);
    expect(r.scope.w.v).toBe("‹secret›");
  });

  it("redacts before the cache, so a second resolve gets the redacted body too", async () => {
    const { base, seen } = await upstream(echo);
    const h = makeHarness({ config: { httpAllowPrivate: true, secrets: keySecrets } });
    noForms(await preview(h, definition(http(base))));
    noForms(await preview(h, definition(http(base))));
    expect(seen).toHaveLength(1);
  });

  it("redacts on the screen and test endpoints too", async () => {
    const { base } = await upstream(echo);
    const h = makeHarness({ config: { httpAllowPrivate: true, secrets: keySecrets } });
    const def = { ...definition(http(base)), screens: { s: { root: { type: "Text", text: "{{ $string(w) }}" } } } };
    const res = await h.req("POST", "/v1/builder/preview", { body: { definition: def, data: "live", screenParams: {} } });
    const body = await res.json();
    expect(Object.keys((body as any).screens)).toEqual(["s"]);
    noForms(body);
    const test = await h.req("POST", "/v1/builder/sources/test", { body: { http: http(base, { transform: "{ 'v': a & b }" }) } });
    noForms(await test.json());
  });
});

describe("secrets: never in the expression scope (B2)", () => {
  const withSecret = (extra: Record<string, unknown> = {}) => makeHarness({ config: { httpAllowPrivate: true, secrets, ...extra } });
  const noLeak = (value: unknown) => expect(JSON.stringify(value)).not.toContain(SECRET);

  it.each([
    ["$lookup($, 'sec' & 'rets').API_KEY", "{{ $lookup($, 'sec' & 'rets').API_KEY }}"],
    ["$string($)", "{{ $string($) }}"],
    ["$$", "{{ $$ }}"],
    ["$$.secrets.API_KEY", "{{ $$.secrets.API_KEY }}"],
    ["$keys($)", "{{ $keys($) }}"],
  ])("%s in a header or the URL does not expose the secret", async (_name, template) => {
    const { base, seen } = await upstream((_req, res) => json(res, { v: 1 }));
    const h = withSecret();
    const r = await preview(h, definition({ url: `${base}/?x=${template}`, headers: { "X-A": "{{ secrets.API_KEY }}", "X-B": template } }));
    noLeak(r);
    for (const s of seen) {
      expect(s.url).not.toContain(SECRET);
      expect(s.headers["x-b"] ?? "").not.toContain(SECRET);
    }
    // whatever the other expression yields, it only saw { user, now }
    if (seen.length > 0) expect(seen[0]!.headers["x-a"]).toBe(SECRET);
  });

  it("`$string($)` in a header shows only user and now", async () => {
    const { base, seen } = await upstream((_req, res) => json(res, { v: 1 }));
    await preview(withSecret(), definition({ url: `${base}/`, headers: { "X-A": "{{ secrets.API_KEY }}", "X-B": "{{ $keys($) }}" } }));
    expect(JSON.parse(seen[0]!.headers["x-b"] as string)).toEqual(["user", "now"]);
  });

  it("a secret doesn't follow a cross-host redirect, whatever header it travels in", async () => {
    const sent: { host: string; headers: Record<string, string> }[] = [];
    const transport: Transport = async (url, init) => {
      sent.push({ host: url.host, headers: init.headers });
      return url.host === "api.example.com" ? fakeResponse(302, "", { location: "https://other.example.org/x" }) : fakeResponse(200, '{"v":1}');
    };
    const h = makeHarness({
      httpTransport: transport,
      config: { secrets: [{ name: "API_KEY", value: SECRET, hosts: ["api.example.com"] }] },
    });
    const r = await preview(h, definition({
      url: "https://api.example.com/", headers: { "X-Api-Key": "{{ secrets.API_KEY }}", "X-Mixed": "{{ $string($) }}", "X-Plain": "p" },
    }));
    expect(errors(r)).toEqual([]);
    expect(sent.map((s) => s.host)).toEqual(["api.example.com", "other.example.org"]);
    expect(sent[0]!.headers["x-api-key"]).toBe(SECRET);
    expect(sent[1]!.headers).toEqual({ accept: "application/json", "user-agent": "widgfred-poc" });
  });

  it("allows a whole binding with whitespace inside the braces, mixed with literal text", async () => {
    const { base, seen } = await upstream((_req, res) => json(res, { v: 1 }));
    const r = await preview(withSecret(), definition({ url: `${base}/`, headers: { Authorization: "Bearer {{   secrets.API_KEY\t}}", "X-Two": "{{secrets.API_KEY}}-{{ secrets.API_KEY }}" } }));
    expect(errors(r)).toEqual([]);
    expect(seen[0]!.headers.authorization).toBe(`Bearer ${SECRET}`);
    expect(seen[0]!.headers["x-two"]).toBe(`${SECRET}-${SECRET}`);
  });
});

describe("secrets: derived text never reaches issues (B3)", () => {
  const noLeak = (value: unknown) => {
    const text = JSON.stringify(value);
    for (const fragment of [SECRET, SECRET.slice(1), SECRET.toUpperCase(), SECRET.slice(3).toUpperCase()]) expect(text).not.toContain(fragment);
  };

  it.each([
    ["$error($substring(secrets.API_KEY, 1))", "{{ $error($substring(secrets.API_KEY, 1)) }}"],
    ["$uppercase(secrets.API_KEY)", "{{ $uppercase(secrets.API_KEY) }}"],
    ["$error(secrets.API_KEY)", "{{ $error(secrets.API_KEY) }}"],
  ])("%s is rejected with a fixed message before any evaluation", async (_name, template) => {
    const { base, seen } = await upstream((_req, res) => json(res, {}));
    const h = makeHarness({ config: { httpAllowPrivate: true, secrets } });
    for (const [path, http] of [
      ["/dataSources/0/http/url", { url: `${base}/?x=${template}` }],
      ["/dataSources/0/http/headers/X-K", { url: `${base}/`, headers: { "X-K": template } }],
    ] as const) {
      const r = await preview(h, definition(http));
      expect(r.issues).toContainEqual({ level: "error", path, message: "`secrets` can only be used as a whole `{{ secrets.NAME }}` binding" });
      noLeak(r);
    }
    expect(seen).toEqual([]);
  });
});

describe("web API sources: limits and ordering (W4, R3-002)", () => {
  it("evicts the oldest entry beyond 100 cached responses", async () => {
    const { base, seen } = await upstream((_req, res) => json(res, { v: 1 }));
    const h = makeHarness({ config: { httpAllowPrivate: true } });
    for (let i = 0; i < 101; i++) await preview(h, definition({ url: `${base}/n${i}` }));
    expect(seen).toHaveLength(101);
    await preview(h, definition({ url: `${base}/n100` })); // still cached
    expect(seen).toHaveLength(101);
    await preview(h, definition({ url: `${base}/n0` })); // evicted
    expect(seen).toHaveLength(102);
  });

  it("doesn't cache a body over 256 KB, but still returns it", async () => {
    const big = { pad: "x".repeat(300 * 1024) };
    const { base, seen } = await upstream((req, res) => json(res, req.url === "/big" ? big : { v: 1 }));
    const h = makeHarness({ config: { httpAllowPrivate: true } });
    const first = await preview(h, definition({ url: `${base}/big` }));
    expect(first.scope.w).toEqual(big);
    await preview(h, definition({ url: `${base}/big` }));
    expect(seen.filter((s) => s.url === "/big")).toHaveLength(2);
    await preview(h, definition({ url: `${base}/small` }));
    await preview(h, definition({ url: `${base}/small` }));
    expect(seen.filter((s) => s.url === "/small")).toHaveLength(1);
  });

  const two = (aUrl: string, bUrl: string) => ({
    schemaVersion: 1, id: "wd_two", name: "Two",
    dataSources: [{ id: "a", http: { url: aUrl } }, { id: "b", http: { url: bUrl } }],
    refresh: { mode: "interval", minIntervalMinutes: 15, fallbackIntervalMinutes: 30 },
    families: { systemSmall: { root: { type: "Text", text: "{{ $string(a.v) }}{{ $string(b.v) }}" } } },
  });

  it("keeps definition order for data and issues when the first source answers slower", async () => {
    const { base } = await upstream((req, res) => {
      const reply = () => req.url!.startsWith("/fail") ? json(res, {}, 503) : json(res, { v: req.url });
      if (req.url!.includes("slow")) setTimeout(reply, 120);
      else reply();
    });
    const h = makeHarness({ config: { httpAllowPrivate: true } });
    const ok = await preview(h, two(`${base}/slow-ok`, `${base}/fast-ok`));
    expect(Object.keys(ok.scope).slice(0, 2)).toEqual(["a", "b"]);
    expect(ok.scope.a).toEqual({ v: "/slow-ok" });

    const bothFail = await preview(h, two(`${base}/fail-slow`, `${base}/fail-fast`));
    expect(bothFail.issues.map((i) => i.path)).toEqual(["/dataSources/0/http/url", "/dataSources/1/http/url"]);

    const oneFails = await preview(h, two(`${base}/slow-ok2`, `${base}/fail-fast`));
    expect(oneFails.issues.map((i) => i.path)).toEqual(["/dataSources/1/http/url"]);
    const firstFails = await preview(h, two(`${base}/fail-slow2`, `${base}/fast-ok2`));
    expect(firstFails.issues.map((i) => i.path)).toEqual(["/dataSources/0/http/url"]);
  });
});

// ───────────────────────── revise round 2 ─────────────────────────

describe("secrets in the URL authority (round 2, B1)", () => {
  const M = "AbCdEfGh12Zz";
  const NUM = "12345678";
  const round2 = [{ name: "M", value: M, hosts: ["pub.test"] }, { name: "NUM", value: NUM, hosts: ["pub.test"] }];
  const NO_AUTHORITY = "secrets can't be used in the site address; put them in the path, query or a header";
  // What URL normalisation turns the secret into: lowercased, or a numeric host as dotted IPv4.
  const forms = [M, M.toLowerCase(), M.toUpperCase(), NUM, "0.188.97.78", encodeURIComponent(M)];
  const noForms = (value: unknown) => {
    const text = JSON.stringify(value).toLowerCase();
    for (const f of forms) expect(text).not.toContain(f.toLowerCase());
  };
  const make = () => {
    const resolved: string[] = [];
    const h = makeHarness({
      config: { secrets: round2, httpAllowedHosts: [] },
      httpResolve: async (name) => { resolved.push(name); return [{ address: "93.184.216.34", family: 4 }]; },
      httpTransport: async () => fakeResponse(200, "{}"),
    });
    return { h, resolved };
  };

  it.each([
    ["a secret inside the host name", "https://{{secrets.M}}.pub.test/x"],
    ["a numeric secret as the whole host", "https://{{secrets.NUM}}/"],
    ["a secret as userinfo", "https://user:{{secrets.M}}@pub.test/x"],
    ["a secret as the port", "https://pub.test:{{secrets.NUM}}/x"],
    ["a secret in an authority-only URL", "https://{{secrets.M}}.pub.test"],
  ])("rejects %s with a fixed message, before any evaluation or request", async (_name, url) => {
    const { h, resolved } = make();
    const r = await preview(h, definition({ url }));
    expect(r.issues).toEqual([{ level: "error", path: "/dataSources/0/http/url", message: NO_AUTHORITY }]);
    expect(resolved).toEqual([]);
    noForms(r);
  });

  it("POST /sources/test gives the same fixed message and never echoes the secret", async () => {
    const { h } = make();
    for (const url of ["https://{{secrets.M}}.pub.test/x", "https://{{secrets.NUM}}/"]) {
      const res = await h.req("POST", "/v1/builder/sources/test", { body: { http: { url } } });
      const text = await res.text();
      expect(JSON.parse(text)).toMatchObject({ ok: false, issues: [{ message: NO_AUTHORITY }] });
      noForms(text);
    }
  });

  it("allows secrets in the path, query and headers (the host stays literal)", async () => {
    const { h } = make();
    const r = await preview(h, definition({ url: "https://pub.test/{{secrets.M}}?k={{secrets.NUM}}", headers: { "X-K": "{{secrets.M}}" } }));
    expect(r.issues.some((i) => i.message === NO_AUTHORITY)).toBe(false);
    expect(r.issues.some((i) => i.message.includes("isn't allowed") || i.message.includes("can't be sent"))).toBe(false);
  });

  it("the host check never prints the resolved host when the URL holds a secret", async () => {
    const { h } = make();
    const r = await preview(h, definition({ url: "https://Other.Test/{{secrets.M}}?k={{secrets.NUM}}" }));
    const messages = r.issues.map((i) => i.message);
    expect(messages).toContain("secret M isn't allowed for this site");
    expect(messages).toContain("secret NUM isn't allowed for this site");
    expect(JSON.stringify(r).toLowerCase()).not.toContain("other.test");
    noForms(r);
  });

  it("the host check names a literal host when the URL itself has no bindings", async () => {
    const { h } = make();
    const r = await preview(h, definition({ url: "https://Other.Test/x", headers: { "X-K": "{{secrets.M}}" } }));
    expect(r.issues).toContainEqual({ level: "error", path: "/dataSources/0/http/headers/X-K", message: "secret M can't be sent to host other.test" });
    noForms(r);
  });

  it("the host check doesn't print a host built from bindings", async () => {
    const { h } = make();
    const r = await preview(h, definition({ url: "https://{{'Other'}}.test/x", headers: { "X-K": "{{secrets.M}}" } }));
    expect(r.issues).toContainEqual({ level: "error", path: "/dataSources/0/http/headers/X-K", message: "secret M isn't allowed for this site" });
  });
});

describe("one message for an unresolvable and a private name (round 2, W1)", () => {
  const SAME = (host: string) => `could not reach ${host}: it doesn't resolve to a public address`;
  const run = (resolve: () => Promise<{ address: string; family: number }[]>, host = "x.test") =>
    createSafeFetch({ ...baseOptions, allowPrivate: false, resolve }).bind(null, `https://${host}/`, {});

  it("a name that resolves to a private address", async () => {
    await expect(run(async () => [{ address: "10.0.0.5", family: 4 }])()).rejects.toThrow(new RegExp(`^${SAME("x.test").replace(/[.?]/g, "\\$&")}$`));
  });

  it("a name that doesn't exist (ENOTFOUND, or no addresses)", async () => {
    const missing = () => Promise.reject(Object.assign(new Error("getaddrinfo ENOTFOUND x.test"), { code: "ENOTFOUND" }));
    const e1 = await run(missing)().catch((e: Error) => e.message);
    const e2 = await run(async () => [])().catch((e: Error) => e.message);
    const e3 = await run(async () => [{ address: "10.0.0.5", family: 4 }])().catch((e: Error) => e.message);
    expect(e1).toBe(SAME("x.test"));
    expect(e2).toBe(SAME("x.test"));
    expect(e3).toBe(SAME("x.test"));
  });

  it("a literal private IP may still say it is blocked", async () => {
    const err = await createSafeFetch({ ...baseOptions, allowPrivate: false }).bind(null, "https://10.1.2.3/", {})().catch((e: Error) => e.message);
    expect(err).toBe("blocked: 10.1.2.3 is a private address");
  });
});
