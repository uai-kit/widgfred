import { createHash } from "node:crypto";
import {
  canonicalJson,
  FAMILIES,
  SCHEMA_VERSION,
  validateResolvedLayout,
  type Family,
  type Snapshot,
  type ValidationIssue,
  type WidgetDefinition,
} from "@widgfred/schema";
import type { Sources, SourceParams } from "../sources/index.ts";
import { iso, type Clock, type User } from "../types.ts";
import { createBindingResolver, createEvaluator } from "./bindings.ts";

export type DataMode = "sample" | "live";

export interface ResolveRequest {
  definition: WidgetDefinition;
  version: number;
  user: User;
  data: DataMode;
}

export interface ResolveResult {
  /** Only families without error issues get a snapshot. */
  snapshots: Partial<Record<Family, Snapshot>>;
  issues: ValidationIssue[];
  /** The binding context that was used (the builder uses it for autocomplete). */
  scope: Record<string, unknown>;
}

const hasError = (issues: ValidationIssue[]) => issues.some((i) => i.level === "error");

export function createResolver({ sources, clock }: { sources: Sources; clock: Clock }) {
  /** Evaluates `{{ }}` in data-source params against `{ user, now }`; no data exists yet at this point. */
  async function resolveParams(
    definition: WidgetDefinition, user: User, now: string, issues: ValidationIssue[],
  ): Promise<SourceParams[]> {
    const resolve = createBindingResolver(createEvaluator(user.locale, user.timeZone), { user, now }, issues);
    const all: SourceParams[] = [];
    for (const [i, ds] of definition.dataSources.entries()) {
      const params: SourceParams = {};
      for (const [key, raw] of Object.entries(ds.params ?? {})) {
        const path = `/dataSources/${i}/params/${key}`;
        const value = await resolve(raw, path);
        if (value === undefined) continue;
        if (["string", "number", "boolean"].includes(typeof value)) params[key] = value as string | number | boolean;
        else issues.push({ level: "error", path, message: "param must resolve to a string, number or boolean" });
      }
      all.push(params);
    }
    return all;
  }

  async function loadData(
    definition: WidgetDefinition, user: User, mode: DataMode, now: string, issues: ValidationIssue[],
  ): Promise<Record<string, unknown>> {
    const paramsPerSource = await resolveParams(definition, user, now, issues);
    const data: Record<string, unknown> = {};
    for (const [i, ds] of definition.dataSources.entries()) {
      if (ds.id === "user" || ds.id === "now") {
        issues.push({ level: "error", path: `/dataSources/${i}/id`, message: `"${ds.id}" is reserved in bindings` });
        continue;
      }
      const source = sources.get(ds.ref);
      if (!source) {
        issues.push({ level: "error", path: `/dataSources/${i}/ref`, message: `unknown data source "${ds.ref}"` });
        continue;
      }
      if (mode === "sample") {
        data[ds.id] = source.source.sample;
        continue;
      }
      try {
        data[ds.id] = await source.fetch({ user, params: paramsPerSource[i]! });
      } catch (err) {
        issues.push({ level: "error", path: `/dataSources/${i}`, message: `data source "${ds.id}" failed: ${(err as Error).message}` });
      }
    }
    return data;
  }

  return {
    async resolve({ definition, version, user, data: mode }: ResolveRequest): Promise<ResolveResult> {
      const nowMs = clock.now();
      const now = iso(nowMs);
      const issues: ValidationIssue[] = [];
      const data = await loadData(definition, user, mode, now, issues);
      const scope = { ...data, user, now };
      const result: ResolveResult = { snapshots: {}, issues, scope };
      // A failed source must not turn into a snapshot full of blanks: keep whatever was stored before.
      if (hasError(issues)) return result;

      const evaluate = createEvaluator(user.locale, user.timeZone);
      for (const family of FAMILIES) {
        const authored = definition.families[family];
        if (!authored) continue;
        const base = `/families/${family}`;
        const familyIssues: ValidationIssue[] = [];
        const resolve = createBindingResolver(evaluate, scope, familyIssues);
        const layout = (await resolve(authored, base)) as { root: Snapshot["root"]; background?: Snapshot["background"]; fullBleed?: boolean };
        // Expression failures drop props, which would also trip the schema; the binding issue comes first.
        familyIssues.push(...validateResolvedLayout(family, layout));
        const tagged = familyIssues.map((i) => ({ ...i, family }));
        issues.push(...tagged);
        if (hasError(tagged)) continue;

        const { root, background, fullBleed } = layout;
        result.snapshots[family] = {
          schemaVersion: SCHEMA_VERSION,
          definitionId: definition.id,
          version,
          family,
          generatedAt: now,
          hash: createHash("sha256").update(canonicalJson({ root, background, fullBleed })).digest("hex"),
          root,
          ...(background !== undefined && { background }),
          ...(fullBleed !== undefined && { fullBleed }),
          nextRefresh: iso(nowMs + definition.refresh.fallbackIntervalMinutes * 60_000),
        };
      }
      return result;
    },

    /** Subscription keys this definition listens to for `user` (the index behind webhook fan-out). */
    async subscriptionKeys(definition: WidgetDefinition, user: User): Promise<string[]> {
      const params = await resolveParams(definition, user, iso(clock.now()), []);
      return definition.dataSources.flatMap((ds, i) => sources.get(ds.ref)?.source.subscriptionKeys(params[i]!, user) ?? []);
    },
  };
}

export type Resolver = ReturnType<typeof createResolver>;
