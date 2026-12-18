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

  it.each(["93.184.216.34", "8.8.8.8", "1.1.1.1", "172.15.0.1", "172.32.0.1", "100.63.0.1", "100.128.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"])(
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
    expect(await answer(["93.184.216.34", "10.0.0.5"])).toMatchObject({ message: "blocked: 10.0.0.5 is a private address" });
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
    await expect(fetch("https://rebind.test/", {})).rejects.toThrow("blocked: 10.0.0.5 is a private address");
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

  it("drops Authorization and secret-bearing headers when a redirect changes host, keeps them on the same host", async () => {
    const seen: Record<string, string>[] = [];
    const locations = ["https://api.example.com/v2", "https://cdn.example.net/data"];
    const transport: Transport = async (_url, init) => {
      seen.push(init.headers);
      const next = locations.shift();
      return next ? fakeResponse(302, "", { location: next }) : fakeResponse(200, "[]");
    };
    const fetch = createSafeFetch({ ...baseOptions, allowPrivate: false, transport });
    await fetch("https://api.example.com/v1", { Authorization: "Bearer x", "X-Api-Key": "k", "X-Plain": "p" }, { sensitiveHeaders: ["x-api-key"] });
    expect(Object.keys(seen[0]!)).toEqual(expect.arrayContaining(["authorization", "x-api-key", "x-plain"]));
    expect(Object.keys(seen[1]!)).toEqual(expect.arrayContaining(["authorization", "x-api-key", "x-plain"])); // same host
    expect(Object.keys(seen[2]!).sort()).toEqual(["accept", "user-agent", "x-plain"]);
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

  it("reports a refused connection without the address", async () => {
    const { base } = await upstream((_req, res) => json(res, {}));
    const closed = base.replace(/:\d+$/, ":1");
    await expect(createSafeFetch(baseOptions)(`${closed}/`, {})).rejects.toThrow(/^request failed: ECONNREFUSED$/);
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
    expect(r.issues).toContainEqual(expect.objectContaining({ path: "/dataSources/0/http/url", message: "blocked: 192.168.1.10 is a private address" }));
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

  it("fails loadConfig at startup for SECRET_X without SECRET_X_HOSTS", () => {
    expect(() => loadConfig({ SECRET_X: "v" })).toThrow(/SECRET_X_HOSTS/);
    expect(() => loadConfig({ SECRET_X: "v", SECRET_X_HOSTS: " , " })).toThrow(/SECRET_X_HOSTS/);
  });

  it("parses secrets and hosts from the environment", () => {
    const config = loadConfig({ SECRET_OPENWEATHER_KEY: "abc", SECRET_OPENWEATHER_KEY_HOSTS: "API.openweathermap.org, b.example.com", SECRET_EMPTY: "" });
    expect(config.secrets).toEqual([{ name: "OPENWEATHER_KEY", value: "abc", hosts: ["api.openweathermap.org", "b.example.com"] }]);
    expect(loadConfig({}).secrets).toEqual([]);
  });

  it("redactSecrets masks values and substrings, deeply, and leaves the input alone", () => {
    const input = { a: `Bearer ${SECRET}`, n: [1, { [SECRET]: `x${SECRET}y${SECRET}` }], ok: true };
    expect(redactSecrets(input, secrets)).toEqual({ a: "Bearer ‹secret›", n: [1, { "‹secret›": "x‹secret›y‹secret›" }], ok: true });
    expect(input.a).toContain(SECRET);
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
