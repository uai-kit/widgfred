import jsonata from "jsonata";
import type { ValidationIssue } from "@widgfred/schema";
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

type Part = { text: string } | { expression: string };

function splitTemplate(value: string): Part[] {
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

function stringify(v: unknown): string {
  if (v === undefined || v === null) return "";
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}

/**
 * Resolves `{{ JSONata }}` bindings anywhere inside an authored value (see docs/api.md, "Bindings"):
 * - a string that is exactly one `{{ expr }}` keeps the raw value (number, boolean, array…)
 * - otherwise every `{{ expr }}` is stringified and spliced into the text
 * - `undefined` drops the prop; a failing expression becomes an issue and also drops the prop
 * - Chart `data` that resolves to a single object is wrapped in an array
 */
export function createBindingResolver(evaluate: Evaluate, scope: object, issues: ValidationIssue[]) {
  async function resolveString(value: string, path: string): Promise<unknown> {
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

  async function resolve(value: unknown, path: string): Promise<unknown> {
    if (typeof value === "string") return resolveString(value, path);
    if (Array.isArray(value)) {
      const items: unknown[] = [];
      for (const [i, item] of value.entries()) {
        const r = await resolve(item, `${path}/${i}`);
        if (r !== undefined) items.push(r);
      }
      return items;
    }
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [key, v] of Object.entries(value)) {
        const r = await resolve(v, `${path}/${key}`);
        if (r !== undefined) out[key] = r;
      }
      if (out.type === "Chart" && out.data && typeof out.data === "object" && !Array.isArray(out.data)) {
        out.data = [out.data];
      }
      return out;
    }
    return value;
  }

  return resolve;
}
