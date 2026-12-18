import { createHash } from "node:crypto";
import { canonicalJson, type HttpRequest, type ValidationIssue } from "@widgfred/schema";
import type { Config } from "../config.ts";
import { splitTemplate, stringify, type Evaluate } from "../resolver/bindings.ts";
import type { Clock, User } from "../types.ts";
import { createLoadCache } from "./cache.ts";
import { createSafeFetch, SourceRequestError, type Resolve, type SafeFetchResult, type Transport } from "./safeFetch.ts";
import { redactSecrets, secretRefs, type Secret } from "./secrets.ts";

export interface HttpSourceRun {
  /** The request step worked (a transform error alone doesn't flip this). */
  ok: boolean;
  /** Paths are `${basePath}/url`, `${basePath}/headers/<name>` and `${basePath}/transform`. */
  issues: ValidationIssue[];
  status?: number;
  bytes?: number;
  /** The raw response body (or the sample). Not redacted: callers that show it to a builder user must redact it. */
  body?: unknown;
  /** The result of `transform` (the body itself when there is none). */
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

/** Resolves a template; with `encode`, each `{{ }}` result is URL-encoded. `{{ }}`-free templates are returned as they are. */
async function render(template: string, evaluate: Evaluate, scope: object, encode: boolean): Promise<string> {
  let out = "";
  for (const part of splitTemplate(template)) {
    if ("text" in part) out += part.text;
    else {
      const text = stringify(await evaluate(part.expression, scope));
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
  const cache = createLoadCache<SafeFetchResult>(deps.clock, config.httpTtlSeconds * 1000);
  const secretsByName = new Map(config.secrets.map((s) => [s.name, s]));

  const redact = <T>(value: T): T => redactSecrets(value, config.secrets);

  async function execute(input: HttpSourceInput): Promise<HttpSourceRun> {
    const { http, evaluate, basePath } = input;
    const issues: ValidationIssue[] = [];

    let response: { status?: number; body: unknown; bytes: number };
    if (input.sample !== undefined) {
      response = { body: input.sample, bytes: Buffer.byteLength(JSON.stringify(input.sample)) };
    } else {
      const fetched = await request(input, issues);
      if (!fetched) return { ok: false, issues };
      response = fetched;
    }

    let output = response.body;
    if (http.transform !== undefined) {
      try {
        output = await evaluate(http.transform, response.body as object);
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
    const urlPath = `${basePath}/url`;
    const templates: { path: string; template: string; header?: string; secrets: Secret[] }[] = [
      { path: urlPath, template: http.url, secrets: [] },
      ...Object.entries(http.headers ?? {}).map(([name, template]) => ({
        path: `${basePath}/headers/${name}`, template, header: name.toLowerCase(), secrets: [] as Secret[],
      })),
    ];
    for (const t of templates) {
      const refs = secretRefs(t.template);
      for (const message of refs.errors) error(t.path, message);
      for (const name of refs.names) {
        const secret = secretsByName.get(name);
        if (secret) t.secrets.push(secret);
        else if (!refs.errors.includes(`unknown secret "${name}"`)) error(t.path, `unknown secret "${name}"`);
      }
    }
    const seen = new Set<string>();
    for (const name of Object.keys(http.headers ?? {})) {
      const lower = name.toLowerCase();
      if (FORBIDDEN_HEADERS.has(lower)) error(`${basePath}/headers/${name}`, `header "${name}" is not allowed`);
      else if (seen.has(lower)) error(`${basePath}/headers/${name}`, `header "${name}" is repeated`);
      seen.add(lower);
    }
    if (issues.length > 0) return undefined;

    // 2. Resolve. Only the secrets this source references are in scope.
    const used = [...new Map(templates.flatMap((t) => t.secrets).map((s) => [s.name, s])).values()];
    const scope = { user, now, secrets: Object.fromEntries(used.map((s) => [s.name, s.value])) };
    const resolved: Record<string, string> = {};
    let url = "";
    for (const t of templates) {
      try {
        const text = await render(t.template, evaluate, scope, t.header === undefined);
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
    for (const t of templates) {
      for (const secret of t.secrets) {
        if (!secret.hosts.includes(host)) error(t.path, `secret ${secret.name} can't be sent to host ${host}`);
      }
    }
    if (issues.length > 0) return undefined;

    // 4. Fetch (cached by the resolved request unless the caller bypasses it).
    const sensitiveHeaders = templates.filter((t) => t.header !== undefined && t.secrets.length > 0).map((t) => t.header!);
    const run = () => safeFetch(url, resolved, { sensitiveHeaders });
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
