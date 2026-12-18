// Pure helpers for web API (http) data sources: binding paths, sample guard, ids, headers.
import { HTTP_LIMITS, type DataSourceRef, type HttpRequest, type HttpSourceRef } from "@widgfred/schema";

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;

/** Largest raw response (as JSON) the builder stores as `sample` in a definition. */
export const SAMPLE_MAX_BYTES = 64 * 1024;

/** `a` + `b` → `a.b`; keys that are not identifiers use JSONata backticks: ``a.`temperature_2m max` ``. */
export function appendKey(base: string, key: string): string {
  const seg = IDENT.test(key) ? key : `\`${key}\``;
  return base ? `${base}.${seg}` : seg;
}

/** `a` + 0 → `a[0]`. */
export function appendIndex(base: string, index: number): string {
  return `${base}[${index}]`;
}

/** The text inserted into a widget field. */
export function bindingOf(path: string): string {
  return `{{ ${path} }}`;
}

export function jsonBytes(value: unknown): number {
  const text = JSON.stringify(value);
  return text === undefined ? 0 : new TextEncoder().encode(text).length;
}

export type SampleCheck = { ok: true; bytes: number } | { ok: false; bytes: number; reason: string };

export function checkSample(body: unknown): SampleCheck {
  const bytes = jsonBytes(body);
  if (bytes > SAMPLE_MAX_BYTES) {
    return { ok: false, bytes, reason: `The response is ${formatBytes(bytes)}; samples can be at most ${formatBytes(SAMPLE_MAX_BYTES)}.` };
  }
  return { ok: true, bytes };
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** `api`, `api2`, `api3`… the first name not in `taken`. */
export function uniqueName(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}${n}`)) return `${base}${n}`;
}

/** The schema rejects a bare `https://` (the API validates drafts on save), so a new source starts with a placeholder host. */
export const DEFAULT_URL = "https://example.com/";

export function newHttpSource(takenIds: ReadonlySet<string>): HttpSourceRef {
  return { id: uniqueName("api", takenIds), http: { url: DEFAULT_URL } };
}

/** Appends a web API source to a list of data sources. */
export function addHttpSource(sources: DataSourceRef[]): DataSourceRef[] {
  return [...sources, newHttpSource(new Set(sources.map((d) => d.id)))];
}

/** Sets or removes `headers` (an empty list is dropped, the schema allows omitting it). */
export function withHeaders(http: HttpRequest, headers: Record<string, string>): HttpRequest {
  const { headers: _old, ...rest } = http;
  return Object.keys(headers).length > 0 ? { ...rest, headers } : rest;
}

/** Renames a header keeping its position. A name already in use is refused (returns the same object). */
export function renameHeader(headers: Record<string, string>, from: string, to: string): Record<string, string> {
  if (from === to || to in headers) return headers;
  return Object.fromEntries(Object.entries(headers).map(([k, v]) => [k === from ? to : k, v]));
}

/** Adds an `Authorization: Bearer {{ secrets.NAME }}` header (named `Authorization-2`… if taken). Refused at the header limit. */
export function addSecretHeader(headers: Record<string, string>, secret: string): Record<string, string> {
  if (Object.keys(headers).length >= HTTP_LIMITS.headers) return headers;
  let name = "Authorization";
  for (let n = 2; name in headers; n++) name = `Authorization-${n}`;
  return { ...headers, [name]: `Bearer ${bindingOf(`secrets.${secret}`)}` };
}

/** Adds an empty header row with a unique placeholder name. */
export function addHeaderRow(headers: Record<string, string>): Record<string, string> {
  if (Object.keys(headers).length >= HTTP_LIMITS.headers) return headers;
  let name = "X-Header";
  for (let n = 2; name in headers; n++) name = `X-Header-${n}`;
  return { ...headers, [name]: "" };
}
