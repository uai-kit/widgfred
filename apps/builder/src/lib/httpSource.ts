// Pure helpers for web API (http) data sources: binding paths, sample guard, unique names. The add/edit draft is in sourceDraft.ts.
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
