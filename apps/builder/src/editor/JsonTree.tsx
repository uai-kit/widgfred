// Collapsible JSON viewer, an ARIA tree with a roving tabindex: the whole tree is ONE tab stop, ↑ / ↓ move between
// visible rows, → opens a group (or moves into it), ← closes it (or moves to its parent), Home / End jump to the ends.
// Enter / Space copy the binding `{{ path }}` of the row, or, when the tree isn't copyable, open / close the row. A
// click does the same; the chevron always opens / closes. Every mode is keyboard and screen-reader operable.
// With `onShowList`, a list of objects also gets a "Show as list" button. The button is for the pointer: it is out of the
// tab order (so the tree stays ONE tab stop) and hidden from assistive tech; keyboard and screen-reader users press L on
// the row instead, which the row announces in its description.
import { ChevronDown, ChevronRight, List } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { bindingOf } from "../lib/httpSource.ts";
import {
  childrenOf, entriesOf, initialOpen, isContainer, isListablePath, isObjectList, MAX_ITEMS, MAX_KEYS, navigate, visibleRows,
} from "../lib/jsonTreeNav.ts";
import { copyToClipboard } from "../ui/clipboard.ts";

export { MAX_ITEMS, MAX_KEYS };

interface Props {
  value: unknown;
  /** Path of `value` in the binding scope, e.g. the source id. */
  rootPath: string;
  /** How many levels start expanded. Default: the first two when that shows at most AUTO_OPEN_ROWS rows, else just the root. */
  openDepth?: number;
  /** When false the tree is read-only: rows can still be browsed and opened, but not copied. */
  copyable?: boolean;
  /** Lists of objects get a "Show as list" action (button, and the L key). Leave out when it can't be used. */
  onShowList?: (path: string) => void;
}

/** Up to this many visible rows, the first two levels open on their own. */
export const AUTO_OPEN_ROWS = 40;

/** Rows visible with levels 0 and 1 expanded: the root, its children, and the children of those that are containers. */
export function rowsWhenTwoLevelsOpen(value: unknown): number {
  if (!isContainer(value)) return 1;
  return 1 + childrenOf(value).reduce<number>((n, c) => n + 1 + (isContainer(c) ? childrenOf(c).length : 0), 0);
}

export function defaultOpenDepth(value: unknown): number {
  return rowsWhenTwoLevelsOpen(value) <= AUTO_OPEN_ROWS ? 2 : 1;
}

function preview(v: unknown): string {
  if (typeof v === "string") return JSON.stringify(v.length > 80 ? `${v.slice(0, 79)}…` : v);
  return String(v);
}

interface NodeProps {
  label: string;
  path: string;
  value: unknown;
  depth: number;
  open: ReadonlySet<string>;
  active: string;
  copyable: boolean;
  showList: boolean;
}

function Node({ label, path, value, depth, open, active, copyable, showList }: NodeProps) {
  const container = isContainer(value);
  const isArr = Array.isArray(value);
  const total = container ? (isArr ? value.length : Object.keys(value).length) : 0;
  const expandable = container && childrenOf(value).length > 0;
  const isOpen = expandable && open.has(path);
  const limit = isArr ? MAX_ITEMS : MAX_KEYS;
  const summary = container ? (isArr ? `list · ${total} item${total === 1 ? "" : "s"}` : `${total} field${total === 1 ? "" : "s"}`) : "";
  const kind = value === null ? "null" : typeof value;
  const binding = bindingOf(path);
  const text = container ? summary : preview(value);
  const acts = copyable || expandable;
  const listable = showList && isListablePath(path, value);
  const listHint = listable ? ". Press L to show this list in your layout" : "";

  return (
    <div
      className="jt-item" role="treeitem" data-path={path} tabIndex={path === active ? 0 : -1}
      aria-level={depth + 1} aria-expanded={expandable ? isOpen : undefined}
      aria-label={(copyable ? `${label}: ${text}. Copy ${binding}` : `${label}: ${text}`) + listHint}
      title={copyable ? `Copy ${binding}` : undefined}
    >
      <div className={`jt-row${acts ? " jt-row-act" : ""}`}>
        {expandable ? (
          <span className="jt-toggle" aria-hidden="true">{isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}</span>
        ) : <span className="jt-gap" />}
        <span className="jt-key">{label}</span><span className="jt-colon">:</span>
        {container
          ? <span className="jt-sum">{summary}</span>
          : <span className={`jt-val jt-${kind}`}>{preview(value)}</span>}
        {listable && (
          <button type="button" className="jt-list-btn" tabIndex={-1} aria-hidden="true" data-show-list={path} onMouseDown={(e) => e.preventDefault()}>
            <List size={11} /> Show as list
          </button>
        )}
      </div>
      {isOpen && (
        <div className="jt-children" role="group">
          {entriesOf(value, path).map((e) => (
            <Node key={e.path} label={e.label} path={e.path} value={e.value} depth={depth + 1} open={open} active={active} copyable={copyable} showList={showList} />
          ))}
          {total > limit && <div className="jt-more">+{total - limit} more</div>}
        </div>
      )}
    </div>
  );
}

type Status = { kind: "copied" | "failed"; text: string };

export function JsonTree({ value, rootPath, openDepth, copyable = true, onShowList }: Props) {
  const [status, setStatus] = useState<Status>();
  const [open, setOpen] = useState(() => initialOpen(value, rootPath, openDepth ?? defaultOpenDepth(value)));
  const [focused, setFocused] = useState(rootPath);
  const tree = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const rows = visibleRows(value, rootPath, open);
  // The row that holds the tab stop; the root when the remembered one is gone (collapsed away, or a new value).
  const active = rows.some((r) => r.path === focused) ? focused : rootPath;

  const onCopy = (path: string) => {
    const text = bindingOf(path);
    void copyToClipboard(text).then((ok) => {
      setStatus({ kind: ok ? "copied" : "failed", text });
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setStatus(undefined), ok ? 2000 : 6000);
    });
  };
  const toggle = (path: string, to: boolean) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (to) next.add(path);
      else next.delete(path);
      return next;
    });
  const focusRow = (path: string) => {
    setFocused(path);
    tree.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)?.focus();
  };
  const pathOf = (target: EventTarget) => {
    const el = target as HTMLElement;
    return el.getAttribute?.("role") === "treeitem" ? el.dataset.path : undefined;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const path = pathOf(e.target);
    if (path === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
    const r = navigate(rows, path, e.key, copyable, !!onShowList);
    if (r.focus === undefined && r.setOpen === undefined && !r.copy && !r.showList) return;
    e.preventDefault();
    if (r.showList) return onShowList?.(path);
    if (r.focus !== undefined) focusRow(r.focus);
    if (r.setOpen !== undefined) toggle(path, r.setOpen);
    if (r.copy) onCopy(path);
  };

  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const listBtn = (e.target as HTMLElement).closest<HTMLElement>("[data-show-list]");
    if (listBtn) {
      e.stopPropagation();
      onShowList?.(listBtn.dataset.showList!);
      return;
    }
    const row = (e.target as HTMLElement).closest(".jt-row");
    const item = row?.parentElement;
    const path = item ? pathOf(item) : undefined;
    if (path === undefined) return;
    setFocused(path);
    const r = rows.find((x) => x.path === path);
    if (r?.expandable && ((e.target as HTMLElement).closest(".jt-toggle") || !copyable)) toggle(path, !r.open);
    else if (copyable) onCopy(path);
  };

  const hasList = copyable && containsArray(value);
  const showListHelp = onShowList && containsObjectList(value);
  return (
    <div className="json-tree">
      <div
        ref={tree} role="tree" aria-label={`Fields of ${rootPath}`}
        onKeyDown={onKeyDown} onClick={onClick}
        onFocus={(e) => { const p = pathOf(e.target); if (p !== undefined) setFocused(p); }}
      >
        <Node label={rootPath} path={rootPath} value={value} depth={0} open={open} active={active} copyable={copyable} showList={!!onShowList} />
      </div>
      <div className="jt-status" role="status" aria-live="polite">
        {status?.kind === "copied" ? (
          <span className="jt-copied">Copied <code>{status.text}</code></span>
        ) : status?.kind === "failed" ? (
          <span className="jt-failed">Couldn’t copy to the clipboard. Type <code>{status.text}</code> by hand instead.</span>
        ) : copyable ? (
          <span className="help">
            Click a row to copy its binding.
            {showListHelp ? " On a list, press Show as list (or the L key) to add it to your layout." : hasList && " For a list, copy its name and use it in a list’s Repeat."}
          </span>
        ) : showListHelp ? (
          <span className="help">On a list, press Show as list (or the L key) to add it to your layout.</span>
        ) : null}
      </div>
    </div>
  );
}

function containsArray(v: unknown, depth = 0): boolean {
  if (Array.isArray(v)) return true;
  if (!isContainer(v) || depth > 3) return false;
  return Object.values(v).slice(0, MAX_KEYS).some((x) => containsArray(x, depth + 1));
}

function containsObjectList(v: unknown, depth = 0): boolean {
  if (isObjectList(v)) return true;
  if (!isContainer(v) || Array.isArray(v) || depth > 3) return false;
  return Object.values(v).slice(0, MAX_KEYS).some((x) => containsObjectList(x, depth + 1));
}
