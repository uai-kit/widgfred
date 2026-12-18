// Flattens the binding scope returned by POST /v1/builder/preview into pickable field paths.
import { firstOpenParams } from "./screens.ts";
import { getAt, type Path } from "./tree.ts";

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

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * Evaluates a simple path expression (`{{ news.items[0].title }}`, `news.items[id != 1]`) against the scope.
 * Filters keep the list; a field read on a list reads the first element. Anything fancier gives undefined.
 */
export function evalPath(scope: unknown, expression: string): unknown {
  let src = expression.trim().replace(/^\{\{\s*/, "").replace(/\s*\}\}$/, "").trim();
  let cur: unknown = scope;
  let first = true;
  while (src.length > 0) {
    if (!first) {
      if (src[0] !== ".") return undefined;
      src = src.slice(1);
    }
    const m = /^(?:`([^`]+)`|([A-Za-z_][A-Za-z0-9_]*))/.exec(src);
    if (!m) return undefined;
    src = src.slice(m[0].length);
    const key = (m[1] ?? m[2])!;
    if (Array.isArray(cur)) cur = cur[0];
    cur = isObject(cur) ? cur[key] : undefined;
    first = false;
    while (src[0] === "[") {
      const b = /^\[([^\]]*)\]/.exec(src);
      if (!b) return undefined;
      src = src.slice(b[0].length);
      if (/^\s*\d+\s*$/.test(b[1]!)) cur = Array.isArray(cur) ? cur[Number(b[1])] : undefined;
    }
  }
  return cur;
}

/**
 * Extra pickable fields for a node inside `repeat` containers: for each ancestor with `repeat`, `<as>.<field>` (fields
 * read from the first element of its items, resolved against the scope) and `index`. Inner names shadow outer ones.
 * The node's own `repeat` does not count: it only applies to its children.
 */
export function repeatScope(def: unknown, path: Path, scope: unknown): ScopeField[] {
  const { ctx, names } = repeatContext(def, path, scope);
  if (names.length === 0) return [];
  const out: ScopeField[] = [{ path: "index", type: "number", sample: "0" }];
  for (const as of names) out.push(...flattenScope({ [as]: ctx[as] }));
  return out;
}

/**
 * The values a node at `path` can read: the scope plus, for each ancestor `repeat`, its name bound to the first item
 * (and `index`). `names` are those repeat names, outermost first. The node's own `repeat` does not count.
 */
export function repeatContext(def: unknown, path: Path, scope: unknown): { ctx: Record<string, unknown>; names: string[] } {
  let ctx: Record<string, unknown> = isObject(scope) ? scope : {};
  const names: string[] = [];
  for (let i = 1; i < path.length; i++) {
    const node = getAt(def, path.slice(0, i));
    const rep = isObject(node) ? node.repeat : undefined;
    if (!isObject(rep) || typeof rep.items !== "string") continue;
    const as = typeof rep.as === "string" && IDENT.test(rep.as) ? rep.as : "item";
    const list = evalPath(ctx, rep.items);
    const first = Array.isArray(list) ? list[0] : list;
    ctx = { ...ctx, [as]: first ?? {}, index: 0 };
    if (!names.includes(as)) names.push(as);
  }
  return { ctx, names };
}

/** Fields for a screen's `params`, taken from the first `open` that targets it (when the scope has none). */
export function screenParamFields(def: unknown, screen: string, scope: unknown): ScopeField[] {
  if (isObject(scope) && scope.params !== undefined) return [];
  const params = firstOpenParams(def, screen) ?? {};
  return Object.entries(params).map(([k, v]) => ({
    path: join("params", k),
    type: typeof v === "number" ? "number" : typeof v === "boolean" ? "boolean" : "string",
    sample: sampleOf(v),
  }));
}

/** Everything a node's bind picker can offer: repeat item fields, screen params, then the preview scope. */
export function scopeForNode(def: unknown, path: Path, scope: unknown, base: ScopeField[]): ScopeField[] {
  const screen = path[0] === "screens" && typeof path[1] === "string" ? path[1] : undefined;
  return [...repeatScope(def, path, scope), ...(screen ? screenParamFields(def, screen, scope) : []), ...base];
}

export function filterScope(fields: ScopeField[], query: string): ScopeField[] {
  const q = query.trim().toLowerCase();
  return q ? fields.filter((f) => f.path.toLowerCase().includes(q) || f.sample.toLowerCase().includes(q)) : fields;
}
