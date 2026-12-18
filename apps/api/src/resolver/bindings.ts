import jsonata from "jsonata";
import type { Repeat, ValidationIssue } from "@widgfred/schema";
import { createFormatters } from "./formatters.ts";

// A guard against runaway expressions, not a latency target: JSONata's timebox is wall-clock, so it
// must sit well above OS scheduling and GC pauses or healthy expressions fail under load.
export const EXPRESSION_TIMEOUT_MS = 1000;
export const EXPRESSION_MAX_DEPTH = 100;

export class ExpressionError extends Error {}

/**
 * JSONata's timebox measures wall-clock time from the start of `evaluate`, across its internal awaits.
 * Interleaved evaluations would therefore spend each other's budget and time out spuriously under load.
 * Evaluation is CPU-bound on one thread anyway, so running one at a time (process-wide) costs no
 * throughput and makes each timebox measure only its own expression.
 */
let queue: Promise<unknown> = Promise.resolve();
function serialized<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

export type Evaluate = (expression: string, scope: object) => Promise<unknown>;

/**
 * Builds the sandboxed expression evaluator for one user.
 *
 * Limits: we use JSONata's own `timeout` and `stack` options. JSONata checks them every time it
 * enters an AST node (a "guardrail"), so a runaway `$reduce`/recursion is aborted with D1012/D1011
 * even though evaluation is async; a `Promise.race` timer could never fire while the loop hogs the
 * event loop. Expressions have no I/O: JSONata exposes no network or file functions.
 */
export function createEvaluator(locale: string, timeZone: string): Evaluate {
  const formatters = createFormatters(locale, timeZone);
  const compiled = new Map<string, jsonata.Expression>();

  const compile = (source: string): jsonata.Expression => {
    let expression = compiled.get(source);
    if (!expression) {
      expression = jsonata(source, { timeout: EXPRESSION_TIMEOUT_MS, stack: EXPRESSION_MAX_DEPTH });
      for (const [name, fn] of Object.entries(formatters)) expression.registerFunction(name, fn);
      compiled.set(source, expression);
    }
    return expression;
  };

  return async (source, scope) => {
    try {
      const expression = compile(source);
      const result = await serialized(() => expression.evaluate(scope));
      if (typeof result === "function") throw new ExpressionError("the expression returned a function");
      // Round-trip to plain JSON: strips JSONata's internal sequence markers.
      return result === undefined ? undefined : JSON.parse(JSON.stringify(result));
    } catch (err) {
      throw toExpressionError(err);
    }
  };
}

function toExpressionError(err: unknown): ExpressionError {
  if (err instanceof ExpressionError) return err;
  const e = err as { code?: string; message?: string };
  if (e.code === "D1012") return new ExpressionError(`timed out after ${EXPRESSION_TIMEOUT_MS} ms`);
  if (e.code === "D1011") return new ExpressionError(`exceeded the recursion depth limit of ${EXPRESSION_MAX_DEPTH}`);
  return new ExpressionError(e.message ?? String(err));
}

export type Part = { text: string } | { expression: string };

export function splitTemplate(value: string): Part[] {
  const parts: Part[] = [];
  let last = 0;
  for (const m of value.matchAll(/\{\{([\s\S]+?)\}\}/g)) {
    if (m.index > last) parts.push({ text: value.slice(last, m.index) });
    parts.push({ expression: m[1]!.trim() });
    last = m.index + m[0].length;
  }
  if (last < value.length) parts.push({ text: value.slice(last) });
  return parts;
}

export function stringify(v: unknown): string {
  if (v === undefined || v === null) return "";
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}

/**
 * Resolves `{{ JSONata }}` bindings anywhere inside an authored value (see docs/api.md, "Bindings"):
 * - a string that is exactly one `{{ expr }}` keeps the raw value (number, boolean, array…)
 * - otherwise every `{{ expr }}` is stringified and spliced into the text
 * - `undefined` drops the prop; a failing expression becomes an issue and also drops the prop
 * - Chart `data` that resolves to a single object, and Heatmap `values` that resolve to a single value, are wrapped in an array
 */
export function createBindingResolver(evaluate: Evaluate, rootScope: object, issues: ValidationIssue[]) {
  async function resolveString(value: string, path: string, scope: object): Promise<unknown> {
    const parts = splitTemplate(value);
    if (!parts.some((p) => "expression" in p)) return value;
    try {
      const only = parts[0]!;
      if (parts.length === 1 && "expression" in only) return await evaluate(only.expression, scope);
      let out = "";
      for (const p of parts) out += "text" in p ? p.text : stringify(await evaluate(p.expression, scope));
      return out;
    } catch (err) {
      issues.push({ level: "error", path, message: `binding failed: ${(err as Error).message}` });
      return undefined;
    }
  }

  /**
   * Evaluates `repeat.items` and resolves every authored child once per item, with `{ [as]: item, index }` added
   * to the scope. Returns no children when the items expression fails (the issue is recorded at `.../repeat/items`).
   */
  async function expandRepeat(repeat: Repeat, children: unknown[], path: string, scope: object): Promise<unknown[]> {
    const itemsPath = `${path}/repeat/items`;
    const before = issues.length;
    const raw = await resolveString(repeat.items, itemsPath, scope);
    if (issues.length > before) return [];
    if (raw === undefined || raw === null) return [];
    if (typeof raw === "string" && raw === repeat.items) {
      issues.push({ level: "error", path: itemsPath, message: "repeat items must be a `{{ }}` binding" });
      return [];
    }
    let items = Array.isArray(raw) ? raw : [raw];
    if (typeof repeat.limit === "number" && Number.isFinite(repeat.limit)) items = items.slice(0, Math.max(0, Math.floor(repeat.limit)));
    const as = repeat.as || "item";
    const out: unknown[] = [];
    for (const [index, item] of items.entries()) {
      const itemScope = { ...scope, [as]: item, index };
      for (const [i, child] of children.entries()) {
        const r = await resolve(child, `${path}/children/${i}`, itemScope);
        if (r !== undefined) out.push(r);
      }
    }
    return out;
  }

  async function resolve(value: unknown, path: string, scope: object = rootScope): Promise<unknown> {
    if (typeof value === "string") return resolveString(value, path, scope);
    if (Array.isArray(value)) {
      const items: unknown[] = [];
      for (const [i, item] of value.entries()) {
        const r = await resolve(item, `${path}/${i}`, scope);
        if (r !== undefined) items.push(r);
      }
      return items;
    }
    if (value && typeof value === "object") {
      const { repeat: rawRepeat, ...rest } = value as Record<string, unknown>;
      const repeat = isRepeat(rawRepeat) ? rawRepeat : undefined;
      const out: Record<string, unknown> = {};
      if (rawRepeat !== undefined && !repeat) out.repeat = rawRepeat; // malformed: let schema validation report it
      if (repeat && !Array.isArray(rest.children)) {
        issues.push({ level: "error", path: `${path}/repeat`, message: "`repeat` needs `children` to repeat" });
      }
      for (const [key, v] of Object.entries(rest)) {
        if (key === "children" && repeat && Array.isArray(v)) {
          out.children = await expandRepeat(repeat, v, path, scope);
          continue;
        }
        if (key === "open" && isPlainObject(v)) {
          // `open.screen` is a literal; only the params are bindings.
          const params = v.params === undefined ? undefined : await resolve(v.params, `${path}/open/params`, scope);
          out.open = { ...v, ...(params === undefined ? {} : { params }) };
          if (params === undefined) delete (out.open as Record<string, unknown>).params;
          continue;
        }
        const r = await resolve(v, `${path}/${key}`, scope);
        if (r !== undefined) out[key] = r;
      }
      if (out.type === "Chart" && out.data && typeof out.data === "object" && !Array.isArray(out.data)) {
        out.data = [out.data];
      }
      // JSONata collapses a one-element array into its value: a Heatmap with a single cell still gets an array.
      if (out.type === "Heatmap" && (typeof out.values === "number" || typeof out.values === "boolean")) {
        out.values = [out.values];
      }
      return out;
    }
    return value;
  }

  return resolve;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isRepeat = (v: unknown): v is Repeat => isPlainObject(v) && typeof v.items === "string";
