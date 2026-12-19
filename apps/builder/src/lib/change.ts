// Pure helpers for the "Change a value" action: which built-in values a definition has, what a node's change means in plain
// choices (add / take away / log an option / clear / reset to today), and the changes that fit the item picked.
import type { ChangeAction, StoreKind, StoreOption, StoreSourceRef } from "@widgfred/schema";

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

const KINDS: readonly StoreKind[] = ["count", "choice", "date"];

/** The built-in values (store sources) of a definition, in order. */
export function storeSources(def: unknown): StoreSourceRef[] {
  const sources = isObject(def) && Array.isArray(def.dataSources) ? def.dataSources : [];
  return sources.filter((s): s is StoreSourceRef => isObject(s) && isObject(s.store) && Array.isArray(s.store.items));
}

/** The change of a node, when it has a well-formed one. Only authored fields are read; a clear is an explicit `set: null`. */
export function getChange(node: unknown): ChangeAction | undefined {
  const c = isObject(node) ? node.change : undefined;
  if (!isObject(c) || typeof c.store !== "string" || typeof c.item !== "string") return undefined;
  return {
    store: c.store,
    item: c.item,
    ...(typeof c.add === "number" ? { add: c.add } : {}),
    ...("set" in c && (typeof c.set === "string" || c.set === null) ? { set: c.set } : {}),
    ...(c.today === true ? { today: true as const } : {}),
  };
}

/** What the person building the widget picks: one of five things to do. */
export type ChangeOp = "add" | "remove" | "log" | "clear" | "today";

export interface ChangeChoice { op: ChangeOp; /** Always ≥ 1. */ amount: number; /** "" unless logging an option. */ option: string }

export function changeChoice(change: ChangeAction): ChangeChoice {
  if (change.today === true) return { op: "today", amount: 1, option: "" };
  if (change.set === null) return { op: "clear", amount: 1, option: "" };
  if (typeof change.set === "string") return { op: "log", amount: 1, option: change.set };
  if (typeof change.add === "number" && change.add < 0) return { op: "remove", amount: -change.add, option: "" };
  return { op: "add", amount: typeof change.add === "number" && change.add > 0 ? change.add : 1, option: "" };
}

/** Writes a choice back as the authored change: exactly one of `add`, `set` or `today` is left on it. */
/** A typed Amount: a whole number of 1 or more, else undefined (e.g. the empty field while the user retypes it). */
export function parseAmount(text: string): number | undefined {
  const t = text.trim();
  return /^[0-9]+$/.test(t) && Number(t) >= 1 ? Number(t) : undefined;
}

export function withChangeChoice(change: ChangeAction, op: ChangeOp, value?: number | string): ChangeAction {
  const base = { store: change.store, item: change.item };
  switch (op) {
    case "add":
    case "remove": {
      const n = Math.max(1, Math.floor(Number(value)) || 1);
      return { ...base, add: op === "add" ? n : -n };
    }
    case "log": return { ...base, set: String(value ?? "") };
    case "clear": return { ...base, set: null };
    case "today": return { ...base, today: true };
  }
}

const find = (store: StoreSourceRef | undefined, item: string) => store?.store.items.find((i) => i.id === item);

/** The kinds the item can be: its own when it is named, else any kind the store has (an item of a repeated row can be any of them). */
export function changeKinds(store: StoreSourceRef | undefined, item: string): StoreKind[] {
  const known = find(store, item);
  if (known) return [known.kind];
  const present = KINDS.filter((k) => store?.store.items.some((i) => i.kind === k));
  return present.length > 0 ? [...present] : [...KINDS];
}

/** The options a choice can log: those of the item, or of every choice in the store when the item is a row's. */
export function changeOptions(store: StoreSourceRef | undefined, item: string): StoreOption[] {
  const known = find(store, item);
  const choices = known ? [known] : store?.store.items ?? [];
  const out: StoreOption[] = [];
  for (const c of choices) {
    if (c.kind !== "choice") continue;
    for (const o of c.options) if (!out.some((x) => x.id === o.id)) out.push(o);
  }
  return out;
}

const fits = (op: ChangeOp, kinds: readonly StoreKind[]): boolean =>
  op === "add" || op === "remove" ? kinds.includes("count")
  : op === "log" ? kinds.includes("choice")
  : op === "today" ? kinds.includes("date")
  : kinds.includes("choice") || kinds.includes("date");

/** The operation a new change on an item of this kind starts with. */
function startingChange(base: Pick<ChangeAction, "store" | "item">, kind: StoreKind, options: readonly StoreOption[]): ChangeAction {
  if (kind === "choice") return withChangeChoice(base, "log", options[0]?.id ?? "");
  return withChangeChoice(base, kind === "date" ? "today" : "add", 1);
}

/** What a new change on `store` starts with: the item of the surrounding row if there is one, else the first item. */
export function defaultChange(store: StoreSourceRef, repeatAs: Record<string, string>): ChangeAction {
  const as = repeatAs[store.id];
  const first = store.store.items[0];
  const base = { store: store.id, item: as ? `{{ ${as}.id }}` : first?.id ?? "" };
  const kind = first?.kind ?? "count";
  return startingChange(base, kind, changeOptions(store, first?.id ?? ""));
}

/** Points the change at another item. The operation stays when it still fits the item, else one that does is picked. */
export function withChangeItem(change: ChangeAction, item: string, store: StoreSourceRef | undefined): ChangeAction {
  const kinds = changeKinds(store, item);
  const options = changeOptions(store, item);
  const choice = changeChoice(change);
  const base = { store: change.store, item };
  if (!fits(choice.op, kinds)) return startingChange(base, kinds[0] ?? "count", options);
  if (choice.op === "log" && !options.some((o) => o.id === choice.option)) return withChangeChoice(base, "log", options[0]?.id ?? "");
  return withChangeChoice(base, choice.op, choice.op === "log" ? choice.option : choice.amount);
}

/** Points the change at another set of built-in values, with an item that makes sense there. Unknown stores leave it alone. */
export function withChangeStore(
  change: ChangeAction, storeId: string, ctx: { stores: StoreSourceRef[]; repeatAs: Record<string, string> },
): ChangeAction {
  const to = ctx.stores.find((s) => s.id === storeId);
  if (!to) return { ...change, store: storeId };
  return withChangeItem({ ...change, store: to.id }, defaultChange(to, ctx.repeatAs).item, to);
}
