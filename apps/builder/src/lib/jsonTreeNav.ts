// The keyboard model of the JSON tree, free of React: which rows are visible and where a key press moves focus.
import { appendIndex, appendKey } from "./httpSource.ts";

export const MAX_ITEMS = 20;
export const MAX_KEYS = 100;

export const isContainer = (v: unknown): v is object => v !== null && typeof v === "object";

/** A list whose items are objects (so each can be a row): the only rows that offer "Show as list". */
export function isObjectList(v: unknown): boolean {
  return Array.isArray(v) && v.length > 0 && v[0] !== null && typeof v[0] === "object" && !Array.isArray(v[0]);
}

/** A list that can become a list in the layout: a list of objects, not one inside a single item (`items[0].parts`). */
export function isListablePath(path: string, v: unknown): boolean {
  return isObjectList(v) && !path.includes("[");
}

export const childrenOf = (v: object): unknown[] => (Array.isArray(v) ? v.slice(0, MAX_ITEMS) : Object.values(v).slice(0, MAX_KEYS));

export interface Entry {
  label: string;
  path: string;
  value: unknown;
}

/** The rows shown under a container: the first MAX_ITEMS items of a list, the first MAX_KEYS fields of an object. */
export function entriesOf(value: object, path: string): Entry[] {
  if (Array.isArray(value)) {
    return value.slice(0, MAX_ITEMS).map((v, i) => ({ label: `[${i}]`, path: appendIndex(path, i), value: v }));
  }
  return Object.entries(value).slice(0, MAX_KEYS).map(([k, v]) => ({ label: k, path: appendKey(path, k), value: v }));
}

export interface TreeRow extends Entry {
  depth: number;
  parent: string | undefined;
  container: boolean;
  /** A container with something to show: the only rows that can open and close. */
  expandable: boolean;
  open: boolean;
}

/** Paths of the expandable rows that start open: those above `openDepth` (the root is depth 0). */
export function initialOpen(value: unknown, rootPath: string, openDepth: number): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown, path: string, depth: number) => {
    if (!isContainer(v) || depth >= openDepth || childrenOf(v).length === 0) return;
    out.add(path);
    for (const e of entriesOf(v, path)) walk(e.value, e.path, depth + 1);
  };
  walk(value, rootPath, 0);
  return out;
}

/** The rows on screen, top to bottom: the root and the children of every open row. */
export function visibleRows(value: unknown, rootPath: string, open: ReadonlySet<string>): TreeRow[] {
  const rows: TreeRow[] = [];
  const walk = (entry: Entry, depth: number, parent: string | undefined) => {
    const container = isContainer(entry.value);
    const expandable = container && childrenOf(entry.value as object).length > 0;
    const isOpen = expandable && open.has(entry.path);
    rows.push({ ...entry, depth, parent, container, expandable, open: isOpen });
    if (isOpen) for (const child of entriesOf(entry.value as object, entry.path)) walk(child, depth + 1, entry.path);
  };
  walk({ label: rootPath, path: rootPath, value }, 0, undefined);
  return rows;
}

export interface NavResult {
  /** Move focus to this row. */
  focus?: string;
  /** Open or close the current row. */
  setOpen?: boolean;
  /** Copy the current row's binding. */
  copy?: boolean;
  /** Show the current row's list in the layout. */
  showList?: boolean;
}

/**
 * What a key does on the row `current` (WAI-ARIA tree pattern). Enter/Space copy the binding when the tree is
 * copyable, and otherwise open or close an expandable row. `L` shows a list of objects as a list in the layout, when
 * `canShowList` (the tree was given that action).
 */
export function navigate(rows: readonly TreeRow[], current: string, key: string, copyable: boolean, canShowList = false): NavResult {
  const index = rows.findIndex((r) => r.path === current);
  const row = rows[index];
  if (!row) return {};
  const at = (i: number): NavResult => (rows[i] && i !== index ? { focus: rows[i]!.path } : {});
  switch (key) {
    case "ArrowDown": return at(index + 1);
    case "ArrowUp": return at(index - 1);
    case "Home": return at(0);
    case "End": return at(rows.length - 1);
    case "ArrowRight":
      if (!row.expandable) return {};
      return row.open ? at(index + 1) : { setOpen: true };
    case "ArrowLeft":
      if (row.open) return { setOpen: false };
      return row.parent !== undefined ? { focus: row.parent } : {};
    case "Enter":
    case " ":
      if (copyable) return { copy: true };
      return row.expandable ? { setOpen: !row.open } : {};
    case "l":
    case "L":
      return canShowList && isListablePath(row.path, row.value) ? { showList: true } : {};
    default: return {};
  }
}
