import { createHash } from "node:crypto";
import { canonicalJson, type HttpRequest, type ValidationIssue } from "@widgfred/schema";
import type { Config } from "../config.ts";
import { stringify, type Evaluate } from "../resolver/bindings.ts";
import type { Clock, User } from "../types.ts";
import { createLoadCache } from "./cache.ts";
import { createSafeFetch, SourceRequestError, type Resolve, type SafeFetchResult, type Transport } from "./safeFetch.ts";
import { analyzeTemplate, authorityOf, redactSecrets, SECRET_IN_AUTHORITY_ERROR, type Secret, type TemplatePiece } from "./secrets.ts";

/** Responses larger than this (decoded) are returned but not kept in the cache. */
export const HTTP_CACHE_MAX_BODY_BYTES = 256 * 1024;

export interface HttpSourceRun {
  /** The request step worked (a transform error alone doesn't flip this). */
  ok: boolean;
  /** Paths are `${basePath}/url`, `${basePath}/headers/<name>` and `${basePath}/transform`. */
  issues: ValidationIssue[];
  status?: number;
  bytes?: number;
  /** The response body (or the sample), with secret values redacted. */
  body?: unknown;
  /** The result of `transform` (the body itself when there is none), with secret values redacted. */
  output?: unknown;
}

export interface HttpSourceInput {
  http: HttpRequest;
  user: User;
  now: string;
  evaluate: Evaluate;
  /** `/http` for the test endpoint, `/dataSources/<i>/http` inside a definition. */
  basePath: string;
  /** Skip the TTL cache and coalescing (the builder's "Test request"). */
  bypassCache?: boolean;
  /** Use this as the response body instead of making the request (sample mode). */
  sample?: unknown;
}

export interface HttpSourceDeps {
  config: Config;
  clock: Clock;
  /** Replaces DNS resolution (tests). */
  resolve?: Resolve;
  /** Replaces the socket-level GET (tests). */
  transport?: Transport;
}

// Framing and routing headers are the client's business, not the template author's.
const FORBIDDEN_HEADERS = new Set(["host", "content-length", "transfer-encoding", "connection", "upgrade", "te", "expect", "trailer"]);

const hostOf = (url: URL) => url.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();

/**
 * Resolves a template. Expressions are evaluated against `scope` (which never holds secrets); with `encode`, each
 * result is URL-encoded. Secret values are spliced in afterwards, so no expression ever sees or transforms them.
 */
async function render(
  pieces: TemplatePiece[], evaluate: Evaluate, scope: object, encode: boolean, secretValue: (name: string) => string,
): Promise<string> {
  let out = "";
  for (const piece of pieces) {
    if ("text" in piece) out += piece.text;
    else if ("secret" in piece) out += encode ? encodeURIComponent(secretValue(piece.secret)) : secretValue(piece.secret);
    else {
      const text = stringify(await evaluate(piece.expression, scope));
      out += encode ? encodeURIComponent(text) : text;
    }
  }
  return out;
}

export function createHttpSources(deps: HttpSourceDeps) {
  const { config } = deps;
  const safeFetch = createSafeFetch({
    allowPrivate: config.httpAllowPrivate,
    allowedHosts: config.httpAllowedHosts,
    maxBytes: config.httpMaxBytes,
    timeoutMs: config.sourceTimeoutMs,
    resolve: deps.resolve,
    transport: deps.transport,
  });
  const cache = createLoadCache<SafeFetchResult>(deps.clock, config.httpTtlSeconds * 1000, (r) => r.bytes <= HTTP_CACHE_MAX_BODY_BYTES);
  const secretsByName = new Map(config.secrets.map((s) => [s.name, s]));

  const redact = <T>(value: T): T => redactSecrets(value, config.secrets);

  async function execute(input: HttpSourceInput): Promise<HttpSourceRun> {
    const { http, evaluate, basePath } = input;
    const issues: ValidationIssue[] = [];

    let response: { status?: number; body: unknown; bytes: number };
    if (input.sample !== undefined) {
      response = { body: redact(input.sample), bytes: Buffer.byteLength(JSON.stringify(input.sample)) };
    } else {
      const fetched = await request(input, issues);
      if (!fetched) return { ok: false, issues };
      response = fetched;
    }

    let output = response.body;
    if (http.transform !== undefined) {
      try {
        output = redact(await evaluate(http.transform, response.body as object));
      } catch (err) {
        output = undefined;
        issues.push({ level: "error", path: `${basePath}/transform`, message: redact(`transform failed: ${(err as Error).message}`) });
      }
    }
    return {
      ok: true,
      issues,
      ...(response.status !== undefined && { status: response.status }),
      bytes: response.bytes,
      body: response.body,
      output,
    };
  }

  /** Templates → guarded request. Returns undefined (with the reasons in `issues`) when no request was made or it failed. */
  async function request(input: HttpSourceInput, issues: ValidationIssue[]): Promise<SafeFetchResult | undefined> {
    const { http, user, now, evaluate, basePath } = input;
    const error = (path: string, message: string) => issues.push({ level: "error", path, message: redact(message) });

    // 1. Static check, before any evaluation: which secrets does each template use, and is that use legal?
    //    A secret is only ever a whole `{{ secrets.NAME }}` binding; anything else that mentions `secrets` is refused
    //    with a fixed message.
    const urlPath = `${basePath}/url`;
    const templates: { path: string; pieces: TemplatePiece[]; header?: string; secrets: Secret[]; literalHost?: boolean }[] = [];
    const add = (path: string, template: string, header?: string) => {
      const analyzed = analyzeTemplate(template);
      for (const message of analyzed.errors) error(path, message);
      const used: Secret[] = [];
      for (const piece of analyzed.pieces) {
        if (!("secret" in piece)) continue;
        const secret = secretsByName.get(piece.secret);
        if (secret) used.push(secret);
        else error(path, `unknown secret "${piece.secret}"`);
      }
      // A secret in the site address would be rewritten by URL normalisation (lowercased, or a number turned into an
      // IPv4 address) and could then slip past redaction, so it is refused outright.
      let literalHost: boolean | undefined;
      if (header === undefined) {
        const authority = authorityOf(analyzed.pieces);
        if (authority.some((p) => "secret" in p)) error(path, SECRET_IN_AUTHORITY_ERROR);
        // The resolved host may only be named when it is the author's own literal text and the URL holds no secret.
        literalHost = authority.every((p) => "text" in p) && !analyzed.pieces.some((p) => "secret" in p);
      }
      templates.push({ path, pieces: analyzed.pieces, header, secrets: used, literalHost });
    };
    add(urlPath, http.url);
    for (const [name, template] of Object.entries(http.headers ?? {})) add(`${basePath}/headers/${name}`, template, name.toLowerCase());
    const seen = new Set<string>();
    for (const name of Object.keys(http.headers ?? {})) {
      const lower = name.toLowerCase();
      if (FORBIDDEN_HEADERS.has(lower)) error(`${basePath}/headers/${name}`, `header "${name}" is not allowed`);
      else if (seen.has(lower)) error(`${basePath}/headers/${name}`, `header "${name}" is repeated`);
      seen.add(lower);
    }
    if (issues.length > 0) return undefined;

    // 2. Resolve the other bindings with { user, now } only, then splice the secret values in.
    const scope = { user, now };
    const secretValue = (name: string) => secretsByName.get(name)!.value;
    const resolved: Record<string, string> = {};
    let url = "";
    for (const t of templates) {
      try {
        const text = await render(t.pieces, evaluate, scope, t.header === undefined, secretValue);
        if (t.header === undefined) url = text;
        else if (/[\u0000-\u0008\u000a-\u001f\u007f]/.test(text)) error(t.path, "header value has invalid characters");
        else resolved[t.header] = text;
      } catch (err) {
        error(t.path, `binding failed: ${(err as Error).message}`);
      }
    }
    if (issues.length > 0) return undefined;

    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      error(urlPath, "the URL is not valid after resolving its bindings");
      return undefined;
    }

    // 3. A secret only goes to the hosts listed for it.
    const host = hostOf(parsed);
    const nameHost = templates[0]!.literalHost === true;
    for (const t of templates) {
      for (const secret of t.secrets) {
        if (secret.hosts.includes(host)) continue;
        error(t.path, nameHost ? `secret ${secret.name} can't be sent to host ${host}` : `secret ${secret.name} isn't allowed for this site`);
      }
    }
    if (issues.length > 0) return undefined;

    // 4. Fetch (cached by the resolved request unless the caller bypasses it). The body is redacted before it is
    //    cached, so nothing that echoes a secret back ever sits in the cache or reaches a scope.
    const run = async () => {
      const fetched = await safeFetch(url, resolved);
      return { ...fetched, body: redact(fetched.body) };
    };
    try {
      if (input.bypassCache) return await run();
      const key = createHash("sha256").update(canonicalJson({ url, headers: resolved })).digest("hex");
      return await cache.get(key, run);
    } catch (err) {
      error(urlPath, err instanceof SourceRequestError ? err.message : "request failed");
      return undefined;
    }
  }

  return { execute, redact };
}

export type HttpSources = ReturnType<typeof createHttpSources>;
