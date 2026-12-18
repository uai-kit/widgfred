// Flattens the binding scope returned by POST /v1/builder/preview into pickable field paths.

export type ScopeFieldType = "string" | "number" | "boolean" | "array" | "null";

export interface ScopeField {
  /** Expression to insert inside `{{ }}`, e.g. `bookings.nextArrival.guest` or `bookings.byHour[0].label` */
  path: string;
  type: ScopeFieldType;
  /** Short printable sample of the value */
  sample: string;
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

function join(base: string, key: string): string {
  const seg = IDENT.test(key) ? key : `\`${key}\``;
  return base ? `${base}.${seg}` : seg;
}

function sampleOf(v: unknown): string {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  const text = s ?? String(v);
  return text.length > 40 ? text.slice(0, 39) + "…" : text;
}

/**
 * Leaves become fields; arrays become one field plus the fields of their first element
 * (`items[0].name`), which is enough to build `{{ items[0].name }}` or to see an item's shape.
 */
export function flattenScope(scope: unknown, opts: { maxDepth?: number; maxFields?: number } = {}): ScopeField[] {
  const maxDepth = opts.maxDepth ?? 6;
  const maxFields = opts.maxFields ?? 400;
  const out: ScopeField[] = [];

  const visit = (value: unknown, path: string, depth: number): void => {
    if (out.length >= maxFields) return;
    if (value === null || value === undefined) {
      if (path) out.push({ path, type: "null", sample: "null" });
      return;
    }
    if (Array.isArray(value)) {
      if (path) out.push({ path, type: "array", sample: `${value.length} item${value.length === 1 ? "" : "s"}` });
      if (depth < maxDepth && value.length > 0 && value[0] !== null && typeof value[0] === "object" && !Array.isArray(value[0])) {
        visit(value[0], `${path}[0]`, depth + 1);
      }
      return;
    }
    if (typeof value === "object") {
      if (depth >= maxDepth) return;
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        const child = join(path, k);
        visit(v, child, depth + 1);
      }
      return;
    }
    const type: ScopeFieldType = typeof value === "number" ? "number" : typeof value === "boolean" ? "boolean" : "string";
    out.push({ path, type, sample: sampleOf(value) });
  };

  visit(scope, "", 0);
  return out;
}

export function filterScope(fields: ScopeField[], query: string): ScopeField[] {
  const q = query.trim().toLowerCase();
  return q ? fields.filter((f) => f.path.toLowerCase().includes(q) || f.sample.toLowerCase().includes(q)) : fields;
}
