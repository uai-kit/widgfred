// Pure helpers for the tap actions that use a built-in list or built-in values: which lists a definition has, what a
// surrounding repeat calls their items, and what the node gets when the user switches between Nothing, Open a screen,
// Check today and Change a value (a node has one tap action).
import type { ChangeAction, CheckAction, OpenAction, StoreSourceRef, TrackerSourceRef } from "@widgfred/schema";
import { defaultChange, getChange } from "./change.ts";
import { bareExpression, getAt, type Path } from "./tree.ts";

export { checkSummary } from "./tree.ts";
import { withOpenScreen } from "./screens.ts";

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The built-in lists (tracker sources) of a definition, in order. */
export function trackerSources(def: unknown): TrackerSourceRef[] {
  const sources = isObject(def) && Array.isArray(def.dataSources) ? def.dataSources : [];
  return sources.filter((s): s is TrackerSourceRef => isObject(s) && isObject(s.tracker) && Array.isArray(s.tracker.items));
}

/** The check of a node, when it has a well-formed one. */
export function getCheck(node: unknown): CheckAction | undefined {
  const c = isObject(node) ? node.check : undefined;
  return isObject(c) && typeof c.list === "string" && typeof c.item === "string" ? { list: c.list, item: c.item } : undefined;
}

/**
 * For each built-in list: the name the closest surrounding `repeat` over `<list>.items` gives its items (`habit` in
 * `{{ habit.id }}`). Lists that are not being repeated around the node are left out. Like `repeatContext`, the node's own
 * `repeat` does not count (it only applies to its children), and an inner repeat that reuses a name shadows the outer one.
 */
export function repeatNamesByList(def: unknown, path: Path, trackers: readonly { id: string }[]): Record<string, string> {
  const bound = new Map<string, string | undefined>(); // name → list whose items it stands for
  for (let i = 1; i < path.length; i++) {
    const node = getAt(def, path.slice(0, i));
    const rep = isObject(node) ? node.repeat : undefined;
    if (!isObject(rep) || typeof rep.items !== "string") continue;
    const as = typeof rep.as === "string" && IDENT.test(rep.as) ? rep.as : "item";
    const list = trackers.find((t) => bareExpression(rep.items as string) === `${t.id}.items`)?.id;
    bound.delete(as); // re-inserted last: the innermost repeat is the one found first below
    bound.set(as, list);
  }
  const out: Record<string, string> = {};
  for (const [name, list] of [...bound].reverse()) if (list !== undefined && !(list in out)) out[list] = name;
  return out;
}

export interface TapContext {
  screens: string[];
  trackers: TrackerSourceRef[];
  /** The built-in values of the definition. */
  stores?: StoreSourceRef[];
  /** List or store id → name its items have around the node (see `repeatNamesByList`). */
  repeatAs: Record<string, string>;
}

export type TapMode = "nothing" | "open" | "check" | "change";

/** What a new check on `list` starts with: the item of the surrounding row if there is one, else the list's first item. */
export function defaultCheck(list: TrackerSourceRef, repeatAs: Record<string, string>): CheckAction {
  const as = repeatAs[list.id];
  return { list: list.id, item: as ? `{{ ${as}.id }}` : list.tracker.items[0]?.id ?? "" };
}

/** Points the check at another list, with an item that makes sense there. Unknown lists leave it alone. */
export function withCheckList(check: CheckAction, list: string, ctx: Pick<TapContext, "trackers" | "repeatAs">): CheckAction {
  const to = ctx.trackers.find((t) => t.id === list);
  return to ? defaultCheck(to, ctx.repeatAs) : { ...check, list };
}

/**
 * The props a node gets when the user picks a mode. All three keys are always present, `undefined` meaning "remove it":
 * a node can't have more than one of `open`, `check` and `change`. Check today needs a built-in list and Change a value
 * needs built-in values; without one nothing changes.
 */
export function switchTap(
  mode: TapMode,
  node: { open?: unknown; check?: unknown; change?: unknown },
  ctx: TapContext,
): { open?: OpenAction | undefined; check?: CheckAction | undefined; change?: ChangeAction | undefined } {
  if (mode === "nothing") return { open: undefined, check: undefined, change: undefined };
  if (mode === "open") {
    const open = isObject(node.open) && typeof node.open.screen === "string" ? (node.open as unknown as OpenAction) : undefined;
    return { open: open ?? withOpenScreen(undefined, ctx.screens[0] ?? ""), check: undefined, change: undefined };
  }
  if (mode === "change") {
    const store = ctx.stores?.[0];
    if (!store) return {};
    return { open: undefined, check: undefined, change: getChange(node) ?? defaultChange(store, ctx.repeatAs) };
  }
  const list = ctx.trackers[0];
  if (!list) return {};
  return { open: undefined, check: getCheck(node) ?? defaultCheck(list, ctx.repeatAs), change: undefined };
}
