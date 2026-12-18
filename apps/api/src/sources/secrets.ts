import { splitTemplate } from "../resolver/bindings.ts";

/** A server-side credential a builder user may reference as `{{ secrets.NAME }}` (never its value). */
export interface Secret {
  name: string;
  value: string;
  /** Lowercase hostnames the value may be sent to. */
  hosts: string[];
}

export const REDACTED = "‹secret›";

const NAME = /^[A-Z0-9_]+$/;

/**
 * Reads `SECRET_<NAME>=<value>` and the required `SECRET_<NAME>_HOSTS=<host>[,<host>…]`.
 * Fails at startup (like a bad number) when a secret has no hosts: a secret that can go anywhere is a leak waiting to happen.
 * An empty value counts as unset.
 */
export function parseSecrets(env: Record<string, string | undefined>): Secret[] {
  const secrets: Secret[] = [];
  for (const [key, value] of Object.entries(env)) {
    const m = /^SECRET_([A-Z0-9_]+)$/.exec(key);
    if (!m || m[1]!.endsWith("_HOSTS") || !value) continue;
    const name = m[1]!;
    const hosts = (env[`SECRET_${name}_HOSTS`] ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
    if (hosts.length === 0) {
      throw new Error(`${key} needs ${key}_HOSTS (comma-separated hostnames it may be sent to)`);
    }
    secrets.push({ name, value, hosts });
  }
  return secrets.sort((a, b) => (a.name < b.name ? -1 : 1));
}

export interface SecretRefs {
  /** Distinct, well-formed names referenced as `secrets.NAME`. */
  names: string[];
  /** Misuse: every occurrence of `secrets` that isn't exactly `secrets.NAME`. */
  errors: string[];
}

const ANY = /(?<![\w$])secrets(?![\w$])/g;
// `secrets.NAME`, not reached through another path (`$$.secrets`) and not followed by more path/call syntax.
const ALLOWED = /(?<![\w$.])secrets\.([A-Za-z0-9_]+)(?![\w$.[(])/g;

/** Static check of one `{{ }}` template: which secrets it references, and whether it uses `secrets` in any other way. */
export function secretRefs(template: string): SecretRefs {
  const names = new Set<string>();
  const errors: string[] = [];
  for (const part of splitTemplate(template)) {
    if (!("expression" in part)) continue;
    const total = part.expression.match(ANY)?.length ?? 0;
    if (total === 0) continue;
    const allowed = [...part.expression.matchAll(ALLOWED)];
    if (allowed.length !== total) errors.push("`secrets` can only be used as `secrets.NAME`");
    for (const m of allowed) {
      if (NAME.test(m[1]!) && !m[1]!.endsWith("_HOSTS")) names.add(m[1]!);
      else errors.push(`unknown secret "${m[1]}"`);
    }
  }
  return { names: [...names], errors: [...new Set(errors)] };
}

/** Replaces every occurrence of a secret value (in strings, as a substring too) anywhere in `value`. Returns a copy. */
export function redactSecrets<T>(value: T, secrets: Secret[]): T {
  const values = secrets.map((s) => s.value).filter(Boolean).sort((a, b) => b.length - a.length);
  if (values.length === 0) return value;
  const redactString = (s: string) => values.reduce((out, v) => out.split(v).join(REDACTED), s);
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
