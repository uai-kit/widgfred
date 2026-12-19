import { createHash } from "node:crypto";
import {
  isStoreSource, isTrackerSource, VARIANT_LIMITS,
  type Node, type SnapshotVariants, type StoreItem, type WidgetDefinition,
} from "@widgfred/schema";
import type { User } from "../types.ts";
import { applyOperation, buildStoreData, type StoreOperation, type StoreRow } from "./store.ts";
import { buildTrackerData, localDay, type Checkin } from "./tracker.ts";

/** What each built-in source was resolved from (live mode): the stored rows or check-ins, so a tap can be applied in memory. */
export type SourceInputs = Map<string, { rows?: StoreRow[]; checkins?: Checkin[] }>;

type Tap =
  | { kind: "change"; store: string; item: string; operation: StoreOperation }
  | { kind: "check"; list: string; item: string; done: boolean };

/**
 * The key of an action: the first 12 hex characters of a sha256 over `change:<store>/<item>/<op>/<add or set or empty>`
 * or `check:<list>/<item>/<done>` (`done` is the state the tap sets). Built from the action alone, so the same action
 * has the same key in every family and screen of a definition.
 */
export function variantKey(tap: Tap): string {
  let text: string;
  if (tap.kind === "check") text = `check:${tap.list}/${tap.item}/${tap.done}`;
  else {
    const o = tap.operation;
    text = `change:${tap.store}/${tap.item}/${o.op}/${o.op === "add" ? o.add : o.op === "set" ? o.set : ""}`;
  }
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}

/** The action of a resolved node, as a tap, plus the object that carries its `variant`. Hidden nodes can't be tapped. */
function tapOf(node: Node): { tap: Tap; action: { variant?: string } } | undefined {
  const change = node.change;
  if (change && typeof change === "object" && change.op !== undefined) {
    const operation: StoreOperation | undefined =
      change.op === "add" && typeof change.add === "number" ? { op: "add", add: change.add }
      : change.op === "set" && typeof change.set === "string" ? { op: "set", set: change.set }
      : change.op === "clear" ? { op: "clear" }
      : change.op === "today" ? { op: "today" }
      : undefined;
    if (operation) return { tap: { kind: "change", store: change.store, item: change.item, operation }, action: change };
  }
  const check = node.check;
  if (check && typeof check === "object" && typeof check.done === "boolean") {
    return { tap: { kind: "check", list: check.list, item: check.item, done: !check.done }, action: check };
  }
  return undefined;
}

/**
 * Gives every tappable `change` and `check` node of `root` whose tap would change the stored value a `variant` key,
 * and returns `variants`: for each distinct key, the root resolved again (by `resolveRoot`, given the scope) with that
 * one tap applied in memory. Nothing is written, logged or pushed, and variant roots carry no variants of their own.
 * Keeps the first {@link VARIANT_LIMITS} distinct keys in depth-first order; no-op taps (a clamped add, the current
 * option, a check already in that state) get none. Undefined when there are none. Live data only.
 */
export async function buildVariants(args: {
  definition: WidgetDefinition;
  user: User;
  nowMs: number;
  scope: Record<string, unknown>;
  inputs: SourceInputs;
  root: Node;
  resolveRoot: (scope: Record<string, unknown>) => Promise<Node | undefined>;
}): Promise<SnapshotVariants | undefined> {
  const { definition, user, nowMs, scope, inputs, root, resolveRoot } = args;
  const today = localDay(nowMs, user.timeZone);

  const storeItemOf = (store: string, item: string): StoreItem | undefined => {
    const source = definition.dataSources.find((ds) => isStoreSource(ds) && ds.id === store);
    return source && isStoreSource(source) ? source.store.items.find((i) => i.id === item) : undefined;
  };

  /** The scope with the source this tap touches rebuilt with the tap applied; undefined for a no-op. */
  const scopeAfter = (tap: Tap): Record<string, unknown> | undefined => {
    if (tap.kind === "change") {
      const source = definition.dataSources.find((ds) => isStoreSource(ds) && ds.id === tap.store);
      const item = storeItemOf(tap.store, tap.item);
      const rows = inputs.get(tap.store)?.rows;
      if (!source || !isStoreSource(source) || !item || !rows) return undefined;
      const day = item.kind === "date" ? "" : today;
      const raw = rows.find((r) => r.item === tap.item && r.day === day)?.value;
      const applied = applyOperation(item, raw, tap.operation, today);
      if (!applied.changed) return undefined;
      const next = rows.filter((r) => !(r.item === tap.item && r.day === day));
      if (applied.next !== undefined) next.push({ item: tap.item, day, value: applied.next });
      return { ...scope, [tap.store]: buildStoreData(source.store, { nowMs, timeZone: user.timeZone, rows: next }) };
    }
    const source = definition.dataSources.find((ds) => isTrackerSource(ds) && ds.id === tap.list);
    const checkins = inputs.get(tap.list)?.checkins;
    if (!source || !isTrackerSource(source) || !checkins) return undefined;
    const has = checkins.some((c) => c.item === tap.item && c.day === today);
    if (has === tap.done) return undefined; // already in that state
    const next = checkins.filter((c) => !(c.item === tap.item && c.day === today));
    if (tap.done) next.push({ item: tap.item, day: today });
    return { ...scope, [tap.list]: buildTrackerData(source.tracker, { nowMs, timeZone: user.timeZone, checkins: next }) };
  };

  // Pass 1: the actions in tree order, and which keys earn a slot.
  const found: { key: string; action: { variant?: string } }[] = [];
  const accepted = new Map<string, Record<string, unknown>>();
  const rejected = new Set<string>();
  const visit = (node: Node): void => {
    if (!node || typeof node !== "object" || node.hidden) return;
    const tapped = tapOf(node);
    if (tapped) {
      const key = variantKey(tapped.tap);
      if (!accepted.has(key) && !rejected.has(key)) {
        const after = accepted.size < VARIANT_LIMITS.perSnapshot ? scopeAfter(tapped.tap) : undefined;
        if (after) accepted.set(key, after);
        else rejected.add(key);
      }
      if (accepted.has(key)) found.push({ key, action: tapped.action });
    }
    if ("children" in node && Array.isArray(node.children)) node.children.forEach(visit);
  };
  visit(root);

  // Pass 2: each accepted tap resolved on its own, one after the other.
  const variants: SnapshotVariants = {};
  for (const [key, after] of accepted) {
    const resolved = await resolveRoot(after);
    if (resolved) variants[key] = { root: resolved };
  }
  for (const { key, action } of found) if (variants[key]) action.variant = key;
  return Object.keys(variants).length > 0 ? variants : undefined;
}
