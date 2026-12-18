import { splitTemplate } from "../resolver/bindings.ts";

/** A server-side credential a builder user may reference as `{{ secrets.NAME }}` (never its value). */
export interface Secret {
  name: string;
  value: string;
  /** Lowercase hostnames the value may be sent to. */
  hosts: string[];
}

export const REDACTED = "‹secret›";

/** Shorter values would mangle unrelated text when they are redacted. */
export const MIN_SECRET_LENGTH = 8;

/** Prefix of the environment variables that define secrets. Plain `SECRET_*` variables are somebody else's. */
export const SECRET_ENV_PREFIX = "WIDGFRED_SECRET_";

/**
 * Reads `WIDGFRED_SECRET_<NAME>=<value>` and the required `WIDGFRED_SECRET_<NAME>_HOSTS=<host>[,<host>…]`.
 * Fails at startup (like a bad number) when a secret has no hosts (a secret that can go anywhere is a leak waiting to
 * happen) or a value shorter than MIN_SECRET_LENGTH. An empty value counts as unset.
 */
export function parseSecrets(env: Record<string, string | undefined>): Secret[] {
  const secrets: Secret[] = [];
  for (const [key, value] of Object.entries(env)) {
    const m = /^WIDGFRED_SECRET_([A-Z0-9_]+)$/.exec(key);
    if (!m || m[1]!.endsWith("_HOSTS") || !value) continue;
    const name = m[1]!;
    const hosts = (env[`${key}_HOSTS`] ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
    if (hosts.length === 0) {
      throw new Error(`${key} needs ${key}_HOSTS (comma-separated hostnames it may be sent to)`);
    }
    if (value.length < MIN_SECRET_LENGTH) throw new Error(`${key} must be at least ${MIN_SECRET_LENGTH} characters`);
    secrets.push({ name, value, hosts });
  }
  return secrets.sort((a, b) => (a.name < b.name ? -1 : 1));
}

export const SECRETS_USAGE_ERROR = "`secrets` can only be used as a whole `{{ secrets.NAME }}` binding";

export type TemplatePiece = { text: string } | { expression: string } | { secret: string };

export interface AnalyzedTemplate {
  pieces: TemplatePiece[];
  /** Fixed messages (never built from the expression): any use of `secrets` other than a whole `{{ secrets.NAME }}`. */
  errors: string[];
}

const WHOLE = /^secrets\.([A-Za-z0-9_]+)$/;
const ANY = /(?<![\w$])secrets(?![\w$])/;

/**
 * Static split of one template, before anything is evaluated. Secrets are never part of the JSONata scope: a
 * `{{ secrets.NAME }}` binding (whitespace allowed inside the braces) becomes a `secret` piece that the caller splices
 * in after the other bindings are evaluated. An expression that merely mentions `secrets` is an error.
 */
export function analyzeTemplate(template: string): AnalyzedTemplate {
  const pieces: TemplatePiece[] = [];
  const errors = new Set<string>();
  for (const part of splitTemplate(template)) {
    if ("text" in part) pieces.push(part);
    else {
      const whole = WHOLE.exec(part.expression);
      if (whole) pieces.push({ secret: whole[1]! });
      else if (ANY.test(part.expression)) errors.add(SECRETS_USAGE_ERROR);
      else pieces.push(part);
    }
  }
  return { pieces, errors: [...errors] };
}

export const SECRET_IN_AUTHORITY_ERROR = "secrets can't be used in the site address; put them in the path, query or a header";

/**
 * Which pieces of a URL template can end up in the authority (`scheme://userinfo@host:port`)? Decided from the
 * authored text alone: each binding counts as one opaque character, the authority starts after the first `://` (at the
 * start when there is none) and ends at the first `/`, `?` or `#` of literal text after that.
 */
export function authorityOf(pieces: TemplatePiece[]): TemplatePiece[] {
  const marks: { piece: TemplatePiece; text: string }[] = pieces.map((piece) => ({ piece, text: "text" in piece ? piece.text : "\u0000" }));
  const flat = marks.map((m) => m.text).join("");
  const after = flat.indexOf("://");
  const start = after < 0 ? 0 : after + 3;
  const stop = flat.slice(start).search(/[/?#]/);
  const end = stop < 0 ? flat.length : start + stop;
  const out: TemplatePiece[] = [];
  let offset = 0;
  for (const { piece, text } of marks) {
    if (offset < end && offset + text.length > start) out.push(piece);
    offset += text.length;
  }
  return out;
}

/**
 * Replaces every occurrence of a secret value anywhere in `value` (strings, as a substring too; object keys too),
 * in its raw, encodeURIComponent and encodeURI forms. Returns a copy.
 */
export function redactSecrets<T>(value: T, secrets: Secret[]): T {
  const forms = new Set<string>();
  for (const s of secrets) {
    if (!s.value) continue;
    forms.add(s.value).add(encodeURIComponent(s.value)).add(encodeURI(s.value));
  }
  const needles = [...forms].sort((a, b) => b.length - a.length);
  if (needles.length === 0) return value;
  const redactString = (s: string) => needles.reduce((out, v) => out.split(v).join(REDACTED), s);
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return redactString(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [redactString(k), walk(x)]));
    }
    return v;
  };
  return walk(value) as T;
}
