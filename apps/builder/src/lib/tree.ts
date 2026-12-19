// Pure, immutable tree operations over a WidgetDefinition (or any JSON value).
// Paths are JSON-pointer-like (`/families/systemSmall/root/children/1`), the same format the API uses
// for validation issues, so an issue path can be used directly as a selection.

export type Path = readonly (string | number)[];

const CONTAINERS = new Set(["VStack", "HStack", "ZStack", "ScrollView"]);

export function isContainerType(type: unknown): boolean {
  return typeof type === "string" && CONTAINERS.has(type);
}

export function parsePointer(pointer: string): Path {
  if (pointer === "" || pointer === "/") return [];
  return pointer
    .replace(/^\//, "")
    .split("/")
    .map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~"))
    .map((s) => (/^\d+$/.test(s) ? Number(s) : s));
}

export function toPointer(path: Path): string {
  return path.length === 0 ? "" : "/" + path.map((s) => String(s).replace(/~/g, "~0").replace(/\//g, "~1")).join("/");
}

export function getAt(root: unknown, path: Path): unknown {
  let cur: unknown = root;
  for (const key of path) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string | number, unknown>)[key];
  }
  return cur;
}

/** Returns a copy of `root` with `value` at `path`. `undefined` removes an object key. */
export function setAt<T>(root: T, path: Path, value: unknown): T {
  if (path.length === 0) return value as T;
  const [head, ...rest] = path as [string | number, ...(string | number)[]];
  if (Array.isArray(root)) {
    const copy = root.slice();
    const idx = Number(head);
    const next = setAt(copy[idx], rest, value);
    if (rest.length === 0 && value === undefined) copy.splice(idx, 1);
    else copy[idx] = next;
    return copy as T;
  }
  const obj: Record<string, unknown> = root && typeof root === "object" ? { ...(root as object) } : {};
  const next = setAt(obj[String(head)], rest, value);
  if (rest.length === 0 && value === undefined) delete obj[String(head)];
  else obj[String(head)] = next;
  return obj as T;
}

export function parentPath(path: Path): Path {
  return path.slice(0, -1);
}

export function childrenOf(node: unknown): unknown[] {
  const c = node && typeof node === "object" ? (node as { children?: unknown }).children : undefined;
  return Array.isArray(c) ? c : [];
}

export function isNodePath(root: unknown, path: Path): boolean {
  const n = getAt(root, path);
  return !!n && typeof n === "object" && typeof (n as { type?: unknown }).type === "string";
}

/** True when `path` addresses an item of some `children` array (so it can move/delete/duplicate). */
export function isChildPath(path: Path): boolean {
  return path.length >= 2 && typeof path[path.length - 1] === "number" && path[path.length - 2] === "children";
}

export interface EditResult<T> { root: T; path: Path }

/** Inserts `node` into the `children` of the container at `parent`. `index` defaults to the end. */
export function insertChild<T>(root: T, parent: Path, node: unknown, index?: number): EditResult<T> {
  const list = childrenOf(getAt(root, parent)).slice();
  const at = index === undefined ? list.length : Math.max(0, Math.min(index, list.length));
  list.splice(at, 0, node);
  return { root: setAt(root, [...parent, "children"], list), path: [...parent, "children", at] };
}

/**
 * Where a node added at `selected` would go: inside it when it is a container, otherwise right after it (`index`).
 * Null when there is nowhere to put it (a non-container root).
 */
export function insertionPoint(root: unknown, selected: Path): { parent: Path; index: number | undefined } | null {
  const sel = getAt(root, selected);
  if (isContainerType((sel as { type?: unknown } | undefined)?.type)) {
    // Layouts often end with Spacers that push content up; adding after them would push the new node out of view.
    const kids = childrenOf(sel);
    let index = kids.length;
    while (index > 0 && (kids[index - 1] as { type?: unknown } | undefined)?.type === "Spacer") index--;
    return { parent: selected, index: index === kids.length ? undefined : index };
  }
  if (isChildPath(selected)) return { parent: parentPath(parentPath(selected)), index: (selected[selected.length - 1] as number) + 1 };
  return null;
}

/**
 * Adds a node relative to the selection: inside it when it is a container, otherwise right after it.
 * Returns null when there is nowhere to put it (a non-container root).
 */
export function insertNear<T>(root: T, selected: Path, node: unknown): EditResult<T> | null {
  const at = insertionPoint(root, selected);
  return at ? insertChild(root, at.parent, node, at.index) : null;
}

export function removeNode<T>(root: T, path: Path): EditResult<T> {
  if (!isChildPath(path)) return { root, path };
  const idx = path[path.length - 1] as number;
  const parent = parentPath(parentPath(path));
  const list = childrenOf(getAt(root, parent)).slice();
  list.splice(idx, 1);
  const next = setAt(root, [...parent, "children"], list);
  // Select the neighbour, or the parent when it was the last child.
  const selected: Path = list.length === 0 ? parent : [...parent, "children", Math.min(idx, list.length - 1)];
  return { root: next, path: selected };
}

export function canMove(root: unknown, path: Path, delta: -1 | 1): boolean {
  if (!isChildPath(path)) return false;
  const idx = path[path.length - 1] as number;
  const len = childrenOf(getAt(root, parentPath(parentPath(path)))).length;
  const to = idx + delta;
  return to >= 0 && to < len;
}

export function moveNode<T>(root: T, path: Path, delta: -1 | 1): EditResult<T> {
  if (!canMove(root, path, delta)) return { root, path };
  const idx = path[path.length - 1] as number;
  const parent = parentPath(parentPath(path));
  const list = childrenOf(getAt(root, parent)).slice();
  const [item] = list.splice(idx, 1);
  list.splice(idx + delta, 0, item);
  return { root: setAt(root, [...parent, "children"], list), path: [...parent, "children", idx + delta] };
}

export function duplicateNode<T>(root: T, path: Path): EditResult<T> {
  if (!isChildPath(path)) return { root, path };
  const idx = path[path.length - 1] as number;
  const copy = structuredClone(getAt(root, path));
  return insertChild(root, parentPath(parentPath(path)), copy, idx + 1);
}

/** Every node path under `path` (inclusive), depth-first. */
export function walkNodes(root: unknown, path: Path): Path[] {
  const out: Path[] = [path];
  childrenOf(getAt(root, path)).forEach((_, i) => out.push(...walkNodes(root, [...path, "children", i])));
  return out;
}

/** `{{ result.data.items }}` → `result.data.items`. */
export function bareExpression(binding: string): string {
  return binding.trim().replace(/^\{\{\s*/, "").replace(/\s*\}\}$/, "").trim();
}

/** "Checks today · habits" */
export function checkSummary(check: { list?: unknown; item?: unknown }): string {
  return typeof check.list === "string" && check.list ? `Checks today · ${check.list}` : "Checks today";
}

/** "Changes a value · water" */
export function changeSummary(change: { store?: unknown }): string {
  return typeof change.store === "string" && change.store ? `Changes a value · ${change.store}` : "Changes a value";
}

/** Short human label for a node row in the layer tree. */
export function nodeSummary(node: unknown): string {
  if (!node || typeof node !== "object") return "";
  const n = node as Record<string, unknown>;
  const clip = (s: string) => (s.length > 28 ? s.slice(0, 27) + "…" : s);
  const rep = n.repeat;
  if (rep && typeof rep === "object" && typeof (rep as { items?: unknown }).items === "string") {
    const items = bareExpression((rep as { items: string }).items);
    return items ? `List · ${items}` : "List";
  }
  if (n.check && typeof n.check === "object") return checkSummary(n.check);
  if (n.change && typeof n.change === "object") return changeSummary(n.change);
  switch (n.type) {
    case "Text":
      if (typeof n.text === "string") return clip(n.text);
      if (typeof n.date === "string") return clip(`${String(n.dateStyle ?? "date")}: ${n.date}`);
      return "";
    case "Icon":
      return typeof n.name === "string" ? n.name : "";
    case "Gauge":
    case "Progress":
      return typeof n.label === "string" ? clip(n.label) : "";
    case "Chart":
      return typeof n.chart === "string" ? n.chart : "";
    default:
      return "";
  }
}
