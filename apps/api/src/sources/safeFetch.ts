import dns from "node:dns";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";

/** A request failure whose message is safe to show to a builder user (short, no secret values). */
export class SourceRequestError extends Error {}

export const MAX_REDIRECTS = 3;

// ───────────────────────── addresses ─────────────────────────

function parseIPv4(ip: string): number[] | undefined {
  const parts = ip.split(".");
  if (parts.length !== 4) return undefined;
  const octets = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  return octets.every((o) => o >= 0 && o <= 255) ? octets : undefined;
}

function isPublicIPv4([a, b]: number[]): boolean {
  if (a === 0 || a === 10 || a === 127) return false; // 0/8, 10/8, loopback
  if (a === 100 && b! >= 64 && b! <= 127) return false; // CGNAT 100.64/10
  if (a === 169 && b === 254) return false; // link-local
  if (a === 172 && b! >= 16 && b! <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a! >= 224) return false; // multicast 224/4 and reserved 240/4 (incl. broadcast)
  return true;
}

function parseIPv6(ip: string): number[] | undefined {
  let s = ip.split("%")[0]!;
  const lastColon = s.lastIndexOf(":");
  const tail = s.slice(lastColon + 1);
  if (tail.includes(".")) {
    const o = parseIPv4(tail);
    if (!o) return undefined;
    s = `${s.slice(0, lastColon + 1)}${((o[0]! << 8) | o[1]!).toString(16)}:${((o[2]! << 8) | o[3]!).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return undefined;
  const side = (x: string | undefined) => (x ? x.split(":") : []);
  const head = side(halves[0]);
  const rest = side(halves[1]);
  let groups: string[];
  if (halves.length === 1) groups = head;
  else {
    const fill = 8 - head.length - rest.length;
    if (fill < 1) return undefined;
    groups = [...head, ...Array<string>(fill).fill("0"), ...rest];
  }
  if (groups.length !== 8) return undefined;
  const nums = groups.map((g) => (/^[0-9a-f]{1,4}$/i.test(g) ? parseInt(g, 16) : NaN));
  return nums.every((n) => !Number.isNaN(n)) ? nums : undefined;
}

const v4Of = (hi: number, lo: number) => [hi >> 8, hi & 255, lo >> 8, lo & 255];

function isPublicIPv6(g: number[]): boolean {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g as [number, number, number, number, number, number, number, number];
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0) {
    if (g5 === 0xffff) return isPublicIPv4(v4Of(g6, g7)); // IPv4-mapped ::ffff:a.b.c.d
    if (g5 === 0) return false; // ::, ::1 and the deprecated IPv4-compatible ::a.b.c.d
  }
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return isPublicIPv4(v4Of(g6, g7)); // NAT64
  if (g0 === 0x2002) return isPublicIPv4(v4Of(g1, g2)); // 6to4
  if ((g0 & 0xfe00) === 0xfc00) return false; // unique-local fc00::/7
  if ((g0 & 0xffc0) === 0xfe80) return false; // link-local fe80::/10
  if ((g0 & 0xffc0) === 0xfec0) return false; // site-local (deprecated)
  if ((g0 & 0xff00) === 0xff00) return false; // multicast
  return true;
}

/** True only for a literal IPv4/IPv6 address that is publicly routable. Anything unparseable is refused. */
export function isPublicAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, "");
  if (net.isIPv4(ip)) return isPublicIPv4(parseIPv4(ip)!);
  if (net.isIPv6(ip)) {
    const groups = parseIPv6(ip);
    return groups ? isPublicIPv6(groups) : false;
  }
  return false;
}

export interface ResolvedAddress {
  address: string;
  family: number;
}
export type Resolve = (hostname: string) => Promise<ResolvedAddress[]>;

/** The real resolver: every address the host has (`all`), in the order the OS gives them. */
export const dnsResolve: Resolve = (hostname) => dns.promises.lookup(hostname, { all: true, verbatim: true });

const blocked = (address: string) => new SourceRequestError(`blocked: ${address} is a private address`);

/**
 * The connect-time guard. Node calls this for every connection attempt (also for redirect hops), so a name that
 * resolves to a private address, or that changes its answer between a check and the connect, can't get through.
 */
export function createGuardedLookup(resolve: Resolve, allowPrivate: boolean): net.LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname).then(
      (addresses) => {
        if (addresses.length === 0) return callback(Object.assign(new Error("no address"), { code: "ENOTFOUND" }), "", 4);
        if (!allowPrivate) {
          for (const a of addresses) if (!isPublicAddress(a.address)) return callback(blocked(a.address), "", 4);
        }
        if (options.all) return callback(null, addresses);
        callback(null, addresses[0]!.address, addresses[0]!.family);
      },
      (err) => callback(err, "", 4),
    );
  };
}

// ───────────────────────── transport ─────────────────────────

export interface TransportInit {
  headers: Record<string, string>;
  lookup: net.LookupFunction;
  signal: AbortSignal;
}
/** One GET, no redirects. Replaceable in tests. */
export type Transport = (url: URL, init: TransportInit) => Promise<IncomingMessage>;

const nodeTransport: Transport = (url, { headers, lookup, signal }) =>
  new Promise((resolve, reject) => {
    const mod = url.protocol === "https:" ? https : http;
    const req = mod.request(url, { method: "GET", headers, lookup, signal, agent: false }, resolve);
    req.on("error", reject);
    req.end();
  });

// ───────────────────────── fetch ─────────────────────────

export interface SafeFetchOptions {
  /** Dev flag: allows `http:` and private addresses. */
  allowPrivate: boolean;
  /** Lowercase hostnames; empty means any public host. */
  allowedHosts: string[];
  maxBytes: number;
  timeoutMs: number;
  resolve?: Resolve;
  transport?: Transport;
}

export interface SafeFetchResult {
  status: number;
  body: unknown;
  /** Size of the (decoded) response body. */
  bytes: number;
}

export interface SafeFetchInit {
  /** Lowercase header names that must not follow a redirect to another host (besides the always-dropped ones). */
  sensitiveHeaders?: string[];
}

export type SafeFetch = (url: string, headers: Record<string, string>, init?: SafeFetchInit) => Promise<SafeFetchResult>;

const ALWAYS_SENSITIVE = ["authorization", "proxy-authorization", "cookie"];
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const DEFAULT_HEADERS = { accept: "application/json", "user-agent": "widgfred-poc" };

/** The headers sent on a request: our defaults, overridden by the authored ones (names are case-insensitive). */
export const withDefaultHeaders = (authored: Record<string, string>): Record<string, string> => {
  const out: Record<string, string> = { ...DEFAULT_HEADERS };
  for (const [name, value] of Object.entries(authored)) out[name.toLowerCase()] = value;
  return out;
};

function describeError(err: unknown): string {
  if (err instanceof SourceRequestError) return err.message;
  const e = err as { code?: unknown; errors?: { code?: unknown }[] };
  const code = typeof e?.code === "string" ? e.code : typeof e?.errors?.[0]?.code === "string" ? e.errors[0].code : undefined;
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "could not resolve the host";
  return code ? `request failed: ${code}` : "request failed";
}

export function createSafeFetch(opts: SafeFetchOptions): SafeFetch {
  const lookup = createGuardedLookup(opts.resolve ?? dnsResolve, opts.allowPrivate);
  const transport = opts.transport ?? nodeTransport;

  /** Everything that can be decided from the URL alone; the DNS answer is checked by `lookup` at connect time. */
  function checkUrl(url: URL): void {
    if (url.protocol !== "https:" && !(opts.allowPrivate && url.protocol === "http:")) {
      throw new SourceRequestError("blocked: only https URLs are allowed");
    }
    if (url.username || url.password) throw new SourceRequestError("blocked: credentials in the URL are not allowed");
    const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
    if (opts.allowedHosts.length > 0 && !opts.allowedHosts.includes(host)) {
      throw new SourceRequestError(`blocked: ${host} is not in the allowed hosts`);
    }
    if (opts.allowPrivate) return;
    if (host === "localhost" || host.endsWith(".localhost")) throw new SourceRequestError(`blocked: ${host} is not allowed`);
    if (net.isIP(host) && !isPublicAddress(host)) throw blocked(host);
  }

  async function readBody(res: IncomingMessage, signal: AbortSignal): Promise<{ text: string; bytes: number }> {
    const encoding = String(res.headers["content-encoding"] ?? "identity").toLowerCase();
    const declared = Number(res.headers["content-length"]);
    if (encoding === "identity" && declared > opts.maxBytes) {
      res.destroy();
      throw new SourceRequestError(`response larger than ${opts.maxBytes} bytes`);
    }
    let stream: NodeJS.ReadableStream = res;
    if (encoding === "gzip" || encoding === "x-gzip") stream = res.pipe(zlib.createGunzip());
    else if (encoding === "deflate") stream = res.pipe(zlib.createInflate());
    else if (encoding === "br") stream = res.pipe(zlib.createBrotliDecompress());
    else if (encoding !== "identity") {
      res.destroy();
      throw new SourceRequestError(`unsupported content-encoding ${encoding.slice(0, 20)}`);
    }

    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let bytes = 0;
      const fail = (err: Error) => {
        res.destroy();
        reject(err);
      };
      signal.addEventListener("abort", () => fail(new SourceRequestError(`timed out after ${opts.timeoutMs} ms`)), { once: true });
      res.on("error", fail);
      stream.on("error", () => fail(new SourceRequestError("response could not be read")));
      stream.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > opts.maxBytes) return fail(new SourceRequestError(`response larger than ${opts.maxBytes} bytes`));
        chunks.push(chunk);
      });
      stream.on("end", () => resolve({ text: Buffer.concat(chunks).toString("utf8"), bytes }));
      res.on("close", () => {
        if (!res.complete) fail(new SourceRequestError("connection closed before the response ended"));
      });
    });
  }

  return async function safeFetch(rawUrl, authored, init = {}) {
    const signal = AbortSignal.timeout(opts.timeoutMs);
    const sensitive = new Set([...ALWAYS_SENSITIVE, ...(init.sensitiveHeaders ?? [])]);
    let headers = withDefaultHeaders(authored);
    try {
      let url: URL;
      try {
        url = new URL(rawUrl);
      } catch {
        throw new SourceRequestError("not a valid URL");
      }
      for (let hop = 0; ; hop++) {
        checkUrl(url);
        const res = await transport(url, { headers, lookup, signal });
        const status = res.statusCode ?? 0;
        const location = res.headers.location;
        if (REDIRECTS.has(status) && location) {
          res.destroy();
          if (hop >= MAX_REDIRECTS) throw new SourceRequestError(`more than ${MAX_REDIRECTS} redirects`);
          let next: URL;
          try {
            next = new URL(location, url);
          } catch {
            throw new SourceRequestError("redirect to an invalid URL");
          }
          if (next.host !== url.host) {
            headers = Object.fromEntries(Object.entries(headers).filter(([name]) => !sensitive.has(name.toLowerCase())));
          }
          url = next;
          continue;
        }
        if (status < 200 || status > 299) {
          res.destroy();
          throw new SourceRequestError(`upstream answered ${status}`);
        }
        const { text, bytes } = await readBody(res, signal);
        let body: unknown;
        try {
          body = JSON.parse(text);
        } catch {
          throw new SourceRequestError("response is not JSON");
        }
        return { status, body, bytes };
      }
    } catch (err) {
      if (signal.aborted) throw new SourceRequestError(`timed out after ${opts.timeoutMs} ms`);
      throw err instanceof SourceRequestError ? err : new SourceRequestError(describeError(err));
    }
  };
}
