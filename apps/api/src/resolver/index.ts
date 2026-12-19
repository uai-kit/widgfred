import { createHash } from "node:crypto";
import {
  canonicalJson,
  FAMILIES,
  isAccessoryFamily,
  isHttpSource,
  isStoreSource,
  isTrackerSource,
  SCHEMA_VERSION,
  validateResolvedLayout,
  validateResolvedScreen,
  type Family,
  type Node,
  type ResolvedChangeAction,
  type ScreenSnapshot,
  type Snapshot,
  type ValidationIssue,
  type WidgetDefinition,
} from "@widgfred/schema";
import { createHttpSources, type HttpSources } from "../sources/http.ts";
import type { Sources, SourceParams } from "../sources/index.ts";
import { loadConfig } from "../config.ts";
import { iso, type Clock, type User } from "../types.ts";
import { createBindingResolver, createEvaluator } from "./bindings.ts";
import { buildStoreData, type StoreData, type StoreItemData, type StoreRow } from "./store.ts";
import { buildTrackerData, localDay, nextMidnight, type Checkin, type TrackerData } from "./tracker.ts";
import { buildVariants, type SourceInputs } from "./variants.ts";

export type { Checkin, TrackerData } from "./tracker.ts";
export type { StoreData, StoreRow } from "./store.ts";

/** Reads the stored values of one built-in values store of a definition (all days; the resolver bounds them itself). */
export interface StoreReader {
  list(userId: string, definitionId: string, store: string): StoreRow[];
}

/** Reads the stored check-ins of one built-in list of a definition (all days; the resolver bounds them itself). */
export interface CheckinReader {
  list(userId: string, definitionId: string, list: string): Checkin[];
}

export type DataMode = "sample" | "live";

export type ScreenParams = Record<string, string | number | boolean>;

export interface ResolveRequest {
  definition: WidgetDefinition;
  version: number;
  user: User;
  data: DataMode;
  /** Also resolve every screen (preview and publish). `params[id]` overrides the params taken from the first `open`. */
  screens?: { params?: Record<string, ScreenParams> };
}

export interface ResolveResult {
  /** Only families without error issues get a snapshot. */
  snapshots: Partial<Record<Family, Snapshot>>;
  /** Only when requested with `screens`, and only for screens without error issues. */
  screens: Record<string, ScreenSnapshot>;
  issues: ValidationIssue[];
  /** The binding context that was used (the builder uses it for autocomplete). */
  scope: Record<string, unknown>;
}

const hasError = (issues: ValidationIssue[]) => issues.some((i) => i.level === "error");
const screenIdsOf = (definition: WidgetDefinition): string[] => Object.keys(definition.screens ?? {});

/** `open.params` of the first visible node (tree order) that targets each screen, over the given roots in order. */
function firstOpens(roots: (Node | undefined)[]): Map<string, ScreenParams> {
  const found = new Map<string, ScreenParams>();
  const visit = (node: Node): void => {
    if (node.hidden) return;
    if (node.open && !found.has(node.open.screen)) found.set(node.open.screen, node.open.params ?? {});
    if ("children" in node) node.children.forEach(visit);
  };
  for (const root of roots) if (root) visit(root);
  return found;
}

/**
 * Fills `check.done` of every visible node with today's state of its item, from the data of the list it names.
 * Lists that aren't built-in lists are left for the validator; an item the list doesn't have is an error here.
 */
function fillChecks(node: Node, path: string, data: Record<string, unknown>, trackerIds: string[], issues: ValidationIssue[]): void {
  if (!node || typeof node !== "object" || node.hidden) return;
  const check = node.check;
  if (check && trackerIds.includes(check.list)) {
    const item = (data[check.list] as TrackerData | undefined)?.items.find((i) => i.id === check.item);
    if (item) node.check = { ...check, done: item.doneToday };
    else issues.push({ level: "error", path: `${path}/check`, message: `checks item "${check.item}", which list "${check.list}" doesn't have` });
  }
  if ("children" in node && Array.isArray(node.children)) {
    node.children.forEach((child, i) => fillChecks(child, `${path}/children/${i}`, data, trackerIds, issues));
  }
}

const trackerIdsOf = (definition: WidgetDefinition): string[] => definition.dataSources.filter(isTrackerSource).map((ds) => ds.id);
const storeIdsOf = (definition: WidgetDefinition): string[] => definition.dataSources.filter(isStoreSource).map((ds) => ds.id);

/** The resolved `change` of a node, or the reason it can't be tapped. `store` is what the store source resolved to. */
function resolveChange(change: NonNullable<Node["change"]>, store: StoreData | undefined): { change: ResolvedChangeAction } | { error: string } {
  const id = change.item;
  if (typeof id !== "string") return { error: "`item` must resolve to a string" };
  const item: StoreItemData | undefined = store && Object.hasOwn(store.get, id) ? store.get[id] : undefined;
  if (!item) return { error: `changes item "${id}", which store "${change.store}" doesn't have` };
  const name = item.name;
  // Same words as the publish check of literal items (validateDefinitionChanges), so a problem is reported once.
  const filled = { store: change.store, item: id };
  const tail = { value: item.value, kind: item.kind, itemName: name };

  if (change.add !== undefined) {
    if (item.kind !== "count") return { error: `can't add to "${id}": it is a ${item.kind} item and only count items take \`add\`` };
    const n = change.add;
    const where = item.goal !== undefined ? `${item.value} of ${item.goal}` : `${item.value}`;
    const label = `${n > 0 ? `Add ${n} to` : `Remove ${-n} from`} ${name}, ${where}`;
    return { change: { ...filled, add: n, op: "add", ...tail, ...(item.goal !== undefined && { goal: item.goal }), label } };
  }
  if (change.today !== undefined) {
    if (item.kind !== "date") return { error: `can't set "${id}" to today: it is a ${item.kind} item and only date items take \`today\`` };
    return { change: { ...filled, today: true, op: "today", ...tail, label: `Reset ${name}` } };
  }
  if (change.set === null) {
    if (item.kind === "count") return { error: `can't clear "${id}": it is a count item (clear takes a choice or date item)` };
    return { change: { ...filled, set: null, op: "clear", ...tail, label: `Clear ${name}` } };
  }
  if (typeof change.set === "string") {
    if (item.kind !== "choice") {
      return { error: `can't set "${id}" to an option: it is a ${item.kind} item and only choice items take an option id` };
    }
    const option = item.options.find((o) => o.id === change.set);
    if (!option) return { error: `sets option "${change.set}", which "${id}" doesn't have` };
    return { change: { ...filled, set: option.id, op: "set", ...tail, optionLabel: option.label, label: `Log ${option.label} for ${name}` } };
  }
  return { error: "`change` has no operation: its `add`, `set` or `today` didn't resolve to a value" };
}

/**
 * Fills what devices need into the `change` of every node that names a store source: `op`, the item's current
 * `value`, `kind`, `itemName`, `goal`, `optionLabel` and the accessibility `label`. A bound item the store doesn't
 * have, or one whose kind doesn't fit the operation, is an error at `<path>/change`. A hidden node (or one under a
 * hidden node) can't be tapped, so its `change` is dropped instead of reported. A store that isn't a store source is
 * an error too. (`open`/`check` together with `change` is left for the validator, which sees the filled node.)
 */
function fillChanges(
  node: Node, path: string, data: Record<string, unknown>, storeIds: string[], issues: ValidationIssue[], hidden = false,
): void {
  if (!node || typeof node !== "object") return;
  const isHidden = hidden || node.hidden === true;
  const change = node.change;
  if (change && typeof change === "object") {
    const result = storeIds.includes(change.store)
      ? resolveChange(change, data[change.store] as StoreData | undefined)
      : { error: `changes store "${change.store}", which this widget doesn't define as built-in values` };
    if ("change" in result) node.change = result.change;
    else {
      delete node.change; // never leave a half-filled change for the schema to complain about
      if (!isHidden) issues.push({ level: "error", path: `${path}/change`, message: result.error });
    }
  }
  if ("children" in node && Array.isArray(node.children)) {
    node.children.forEach((child, i) => fillChanges(child, `${path}/children/${i}`, data, storeIds, issues, isHidden));
  }
}

export function createResolver({
  sources, clock, httpSources = createHttpSources({ config: loadConfig({}), clock }), checkins = { list: () => [] },
  values = { list: () => [] },
}: {
  sources: Sources;
  clock: Clock;
  /** Stored check-ins for built-in lists. Defaults to none. */
  checkins?: CheckinReader;
  /** Stored values for built-in values stores. Defaults to none. */
  values?: StoreReader;
  /** Runs web API sources. Defaults to the default configuration (no secrets, public https only). */
  httpSources?: HttpSources;
}) {
  /** Evaluates `{{ }}` in data-source params against `{ user, now }`; no data exists yet at this point. */
  async function resolveParams(
    definition: WidgetDefinition, user: User, now: string, issues: ValidationIssue[],
  ): Promise<SourceParams[]> {
    const resolve = createBindingResolver(createEvaluator(user.locale, user.timeZone), { user, now }, issues);
    const all: SourceParams[] = [];
    for (const [i, ds] of definition.dataSources.entries()) {
      const params: SourceParams = {};
      // Web API sources have no params: their `{{ }}` live in the request and are resolved with it.
      // Built-in lists and values have none either: their items are literals.
      if (isHttpSource(ds) || isTrackerSource(ds) || isStoreSource(ds)) {
        all.push(params);
        continue;
      }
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

  /** `inputs` collects what the built-in sources were resolved from, for variants. */
  async function loadData(
    definition: WidgetDefinition, user: User, mode: DataMode, now: string, issues: ValidationIssue[], inputs: SourceInputs,
  ): Promise<Record<string, unknown>> {
    const paramsPerSource = await resolveParams(definition, user, now, issues);
    const evaluate = createEvaluator(user.locale, user.timeZone);
    // Sources load concurrently (web API requests are slow); results merge in definition order.
    const loaded = await Promise.all(definition.dataSources.map(async (ds, i): Promise<{ issues: ValidationIssue[]; value?: { v: unknown } }> => {
      const found: ValidationIssue[] = [];
      if (ds.id === "user" || ds.id === "now") {
        found.push({ level: "error", path: `/dataSources/${i}/id`, message: `"${ds.id}" is reserved in bindings` });
        return { issues: found };
      }
      if (isTrackerSource(ds)) {
        // Not a registered source: the items are in the definition, the check-ins in our own database.
        const stored = mode === "live" ? checkins.list(user.id, definition.id, ds.id) : undefined;
        inputs.set(ds.id, { ...(stored && { checkins: stored }) });
        const data = buildTrackerData(ds.tracker, {
          nowMs: Date.parse(now), timeZone: user.timeZone,
          ...(stored && { checkins: stored }),
        });
        return { issues: found, value: { v: data } };
      }
      if (isStoreSource(ds)) {
        // Also not a registered source: the items are in the definition, the values in our own database.
        const stored = mode === "live" ? values.list(user.id, definition.id, ds.id) : undefined;
        inputs.set(ds.id, { ...(stored && { rows: stored }) });
        const data = buildStoreData(ds.store, {
          nowMs: Date.parse(now), timeZone: user.timeZone,
          ...(stored && { rows: stored }),
        });
        return { issues: found, value: { v: data } };
      }
      if (isHttpSource(ds)) {
        const run = await httpSources.execute({
          http: ds.http, user, now, evaluate, basePath: `/dataSources/${i}/http`,
          // In sample mode a saved sample stands in for the response and no request is made; a source without a
          // sample is still fetched live (the guard and the secret rules apply either way).
          ...(mode === "sample" && ds.sample !== undefined && { sample: ds.sample }),
        });
        found.push(...run.issues);
        return run.ok && !hasError(found) ? { issues: found, value: { v: run.output } } : { issues: found };
      }
      const source = sources.get(ds.ref);
      if (!source) {
        found.push({ level: "error", path: `/dataSources/${i}/ref`, message: `unknown data source "${ds.ref}"` });
        return { issues: found };
      }
      if (mode === "sample") return { issues: found, value: { v: source.source.sample } };
      try {
        return { issues: found, value: { v: await source.fetch({ user, params: paramsPerSource[i]! }) } };
      } catch (err) {
        found.push({ level: "error", path: `/dataSources/${i}`, message: `data source "${ds.id}" failed: ${(err as Error).message}` });
        return { issues: found };
      }
    }));
    const data: Record<string, unknown> = {};
    for (const [i, result] of loaded.entries()) {
      issues.push(...result.issues);
      if (result.value) data[definition.dataSources[i]!.id] = result.value.v;
    }
    return data;
  }

  /** Resolves one screen against `scope` + `params`; the snapshot is absent when it has errors. */
  async function buildScreen(
    ctx: {
      definition: WidgetDefinition; version: number; user: User; scope: Record<string, unknown>; nowMs: number; inputs: SourceInputs;
    },
    screenId: string,
    params: ScreenParams,
  ): Promise<{ snapshot?: ScreenSnapshot; issues: ValidationIssue[] }> {
    const { definition, version, user, scope, nowMs, inputs } = ctx;
    // Own keys only: `screenId` comes from the client, and inherited members (`constructor`) are truthy.
    const authored = Object.hasOwn(definition.screens ?? {}, screenId) ? definition.screens![screenId] : undefined;
    if (!authored) return { issues: [{ level: "error", screen: screenId, path: `/screens/${screenId}`, message: `no screen "${screenId}"` }] };
    const base = `/screens/${screenId}`;
    const found: ValidationIssue[] = [];
    // `params` sits at the scope root, so both `params.id` and `$$.params.id` work.
    const evaluate = createEvaluator(user.locale, user.timeZone);
    const layoutIn = async (sc: Record<string, unknown>, sink: ValidationIssue[]) => {
      const layout = (await createBindingResolver(evaluate, { ...sc, params }, sink)(authored, base)) as { title?: string; root: ScreenSnapshot["root"]; background?: ScreenSnapshot["background"] };
      fillChecks(layout.root, `${base}/root`, sc, trackerIdsOf(definition), sink);
      fillChanges(layout.root, `${base}/root`, sc, storeIdsOf(definition), sink);
      return layout;
    };
    const layout = await layoutIn(scope, found);
    found.push(...validateResolvedScreen(screenId, layout, screenIdsOf(definition), trackerIdsOf(definition), storeIdsOf(definition)));
    const issues = found.map((i) => ({ ...i, screen: screenId }));
    if (hasError(issues)) return { issues };
    const { title, root, background } = layout;
    const day = localDay(nowMs, user.timeZone);
    const variants = await buildVariants({
      definition, user, nowMs, scope, inputs, root,
      resolveRoot: async (sc) => {
        const sink: ValidationIssue[] = [];
        const resolved = await layoutIn(sc, sink);
        return hasError(sink) ? undefined : resolved.root;
      },
    });
    return {
      issues,
      snapshot: {
        schemaVersion: SCHEMA_VERSION,
        definitionId: definition.id,
        version,
        screen: screenId,
        params,
        ...(title !== undefined && { title }),
        generatedAt: iso(nowMs),
        hash: createHash("sha256").update(canonicalJson({ title, root, background, day, timeZone: user.timeZone, variants })).digest("hex"),
        root,
        ...(background !== undefined && { background }),
        day,
        timeZone: user.timeZone,
        ...(variants && { variants }),
      },
    };
  }

  return {
    async resolve({ definition, version, user, data: mode, screens }: ResolveRequest): Promise<ResolveResult> {
      const nowMs = clock.now();
      const now = iso(nowMs);
      const issues: ValidationIssue[] = [];
      const inputs: SourceInputs = new Map();
      const data = await loadData(definition, user, mode, now, issues, inputs);
      const scope = { ...data, user, now };
      const result: ResolveResult = { snapshots: {}, screens: {}, issues, scope };
      if (definition.refresh.mode === "push" && definition.dataSources.some(isHttpSource)) {
        issues.push({
          level: "warning", path: "/refresh/mode",
          message: `web API sources don't signal changes; this widget updates every ${definition.refresh.fallbackIntervalMinutes} minutes`,
        });
      }
      // A failed source must not turn into a snapshot full of blanks: keep whatever was stored before.
      if (hasError(issues)) return result;

      const screenIds = screenIdsOf(definition);
      const trackerIds = trackerIdsOf(definition);
      const storeIds = storeIdsOf(definition);
      // `doneToday`, `check.done` and the daily values of a store change at the user's midnight: a snapshot never outlives its day.
      const dayEndMs = trackerIds.length + storeIds.length > 0 ? nextMidnight(nowMs, user.timeZone) : Infinity;
      const evaluate = createEvaluator(user.locale, user.timeZone);
      const day = localDay(nowMs, user.timeZone);
      for (const family of FAMILIES) {
        const authored = definition.families[family];
        if (!authored) continue;
        const base = `/families/${family}`;
        const familyIssues: ValidationIssue[] = [];
        const layoutIn = async (sc: Record<string, unknown>, sink: ValidationIssue[]) => {
          const resolved = (await createBindingResolver(evaluate, sc, sink)(authored, base)) as { root: Snapshot["root"]; background?: Snapshot["background"]; fullBleed?: boolean };
          // Expression failures drop props, which would also trip the schema; the binding issue comes first.
          fillChecks(resolved.root, `${base}/root`, sc, trackerIds, sink);
          fillChanges(resolved.root, `${base}/root`, sc, storeIds, sink);
          return resolved;
        };
        const layout = await layoutIn(scope, familyIssues);
        familyIssues.push(...validateResolvedLayout(family, layout, screenIds, trackerIds, storeIds));
        const tagged = familyIssues.map((i) => ({ ...i, family }));
        issues.push(...tagged);
        if (hasError(tagged)) continue;

        const { root, background, fullBleed } = layout;
        // Lock Screen snapshots always say whether to draw the system's soft backdrop (default on).
        const lockScreenBackground = isAccessoryFamily(family) ? definition.lockScreenBackground ?? true : undefined;
        const variants = await buildVariants({
          definition, user, nowMs, scope, inputs, root,
          resolveRoot: async (sc) => {
            const sink: ValidationIssue[] = [];
            const resolved = await layoutIn(sc, sink);
            return hasError(sink) ? undefined : resolved.root;
          },
        });
        result.snapshots[family] = {
          schemaVersion: SCHEMA_VERSION,
          definitionId: definition.id,
          version,
          family,
          generatedAt: now,
          // Covers the day and zone too, so a new day is a new hash even when the root is the same (a 304 can't keep a stale day).
          hash: createHash("sha256").update(canonicalJson({ root, background, fullBleed, lockScreenBackground, day, timeZone: user.timeZone, variants })).digest("hex"),
          root,
          ...(background !== undefined && { background }),
          ...(fullBleed !== undefined && { fullBleed }),
          ...(lockScreenBackground !== undefined && { lockScreenBackground }),
          nextRefresh: iso(Math.min(nowMs + definition.refresh.fallbackIntervalMinutes * 60_000, dayEndMs)),
          day,
          timeZone: user.timeZone,
          ...(variants && { variants }),
        };
      }

      if (screens) {
        // Params: the caller's override, else the first `open` that targets the screen (small, medium, large), else {}.
        const opened = firstOpens(FAMILIES.map((f) => result.snapshots[f]?.root));
        for (const id of screenIds) {
          if (!opened.has(id) && Object.values(result.snapshots).length > 0) {
            issues.push({ level: "warning", screen: id, path: `/screens/${id}`, message: `no widget opens screen "${id}"` });
          }
          const params = screens.params?.[id] ?? opened.get(id) ?? {};
          const built = await buildScreen({ definition, version, user, scope, nowMs, inputs }, id, params);
          issues.push(...built.issues);
          if (built.snapshot) result.screens[id] = built.snapshot;
        }
      }
      return result;
    },

    /** Resolves one screen with `params` in scope (the device endpoint; also used by tests). */
    async resolveScreen(
      req: { definition: WidgetDefinition; version: number; user: User; data: DataMode; screen: string; params: ScreenParams },
    ): Promise<{ snapshot?: ScreenSnapshot; issues: ValidationIssue[] }> {
      const nowMs = clock.now();
      const issues: ValidationIssue[] = [];
      const inputs: SourceInputs = new Map();
      const data = await loadData(req.definition, req.user, req.data, iso(nowMs), issues, inputs);
      if (hasError(issues)) return { issues };
      const scope = { ...data, user: req.user, now: iso(nowMs) };
      return buildScreen({ definition: req.definition, version: req.version, user: req.user, scope, nowMs, inputs }, req.screen, req.params);
    },

    /** Subscription keys this definition listens to for `user` (the index behind webhook fan-out). */
    async subscriptionKeys(definition: WidgetDefinition, user: User): Promise<string[]> {
      const params = await resolveParams(definition, user, iso(clock.now()), []);
      // Web API sources, built-in lists and built-in values send no change signals: they contribute no keys.
      return definition.dataSources.flatMap((ds, i) =>
        isHttpSource(ds) || isTrackerSource(ds) || isStoreSource(ds) ? [] : sources.get(ds.ref)?.source.subscriptionKeys(params[i]!, user) ?? [],
      );
    },
  };
}

export type Resolver = ReturnType<typeof createResolver>;
