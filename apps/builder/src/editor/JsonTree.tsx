// Collapsible JSON viewer. Each row is ONE tab stop: Enter/Space (or a click) copies the binding `{{ path }}` for it,
// → / ← open and close a group, ↑ / ↓ move between rows.
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { appendIndex, appendKey, bindingOf } from "../lib/httpSource.ts";
import { copyToClipboard } from "../ui/clipboard.ts";

export const MAX_ITEMS = 20;
export const MAX_KEYS = 100;

interface Props {
  value: unknown;
  /** Path of `value` in the binding scope, e.g. the source id. */
  rootPath: string;
  /** How many levels start expanded. Default: the first two when that shows at most AUTO_OPEN_ROWS rows, else just the root. */
  openDepth?: number;
  /** When false the tree is read-only (no copying). */
  copyable?: boolean;
}

/** Up to this many visible rows, the first two levels open on their own. */
export const AUTO_OPEN_ROWS = 40;

const isContainer = (v: unknown): v is object => v !== null && typeof v === "object";

const childrenOf = (v: object): unknown[] => (Array.isArray(v) ? v.slice(0, MAX_ITEMS) : Object.values(v).slice(0, MAX_KEYS));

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

function entriesOf(value: object, path: string): { label: string; path: string; value: unknown }[] {
  if (Array.isArray(value)) {
    return value.slice(0, MAX_ITEMS).map((v, i) => ({ label: `[${i}]`, path: appendIndex(path, i), value: v }));
  }
  return Object.entries(value).slice(0, MAX_KEYS).map(([k, v]) => ({ label: k, path: appendKey(path, k), value: v }));
}

function Node({ label, path, value, depth, openDepth, onCopy }: {
  label: string; path: string; value: unknown; depth: number; openDepth: number; onCopy: ((path: string) => void) | undefined;
}) {
  const [open, setOpen] = useState(depth < openDepth);
  const binding = bindingOf(path);
  const container = isContainer(value);
  const isArr = Array.isArray(value);
  const total = container ? (isArr ? value.length : Object.keys(value).length) : 0;
  const limit = isArr ? MAX_ITEMS : MAX_KEYS;
  const summary = container ? (isArr ? `list · ${total} item${total === 1 ? "" : "s"}` : `${total} field${total === 1 ? "" : "s"}`) : "";
  const kind = value === null ? "null" : typeof value;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onCopy?.(path);
    } else if (container && e.key === "ArrowRight" && !open) {
      e.preventDefault();
      setOpen(true);
    } else if (container && e.key === "ArrowLeft" && open) {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const rows = Array.from(e.currentTarget.closest(".json-tree")?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? []);
      const next = rows[rows.indexOf(e.currentTarget) + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) {
        e.preventDefault();
        next.focus();
      }
    }
  };

  const interactive = onCopy
    ? {
        role: "treeitem" as const,
        tabIndex: 0,
        "aria-level": depth + 1,
        "aria-expanded": container ? open : undefined,
        "aria-label": `${label}: ${container ? summary : preview(value)}. Copy ${binding}`,
        title: `Copy ${binding}`,
        onClick: () => onCopy(path),
        onKeyDown,
      }
    : {};

  return (
    <div>
      <div className={`jt-row${onCopy ? " jt-row-copy" : ""}`} {...interactive}>
        {container ? (
          <span
            className="jt-toggle" aria-hidden="true"
            onClick={(e) => { e.stopPropagation(); setOpen(!open); }}
          >
            {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </span>
        ) : <span className="jt-gap" />}
        <span className="jt-key">{label}</span><span className="jt-colon">:</span>
        {container
          ? <span className="jt-sum">{summary}</span>
          : <span className={`jt-val jt-${kind}`}>{preview(value)}</span>}
      </div>
      {container && open && (
        <div className="jt-children">
          {entriesOf(value, path).map((e) => (
            <Node key={e.path} label={e.label} path={e.path} value={e.value} depth={depth + 1} openDepth={openDepth} onCopy={onCopy} />
          ))}
          {total > limit && <div className="jt-more">+{total - limit} more</div>}
        </div>
      )}
    </div>
  );
}

type Status = { kind: "copied" | "failed"; text: string };

export function JsonTree({ value, rootPath, openDepth, copyable = true }: Props) {
  const [status, setStatus] = useState<Status>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const onCopy = (path: string) => {
    const text = bindingOf(path);
    void copyToClipboard(text).then((ok) => {
      setStatus({ kind: ok ? "copied" : "failed", text });
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setStatus(undefined), ok ? 2000 : 6000);
    });
  };

  const hasList = copyable && containsArray(value);
  return (
    <div className="json-tree" role={copyable ? "tree" : undefined} aria-label={copyable ? `Fields of ${rootPath}` : undefined}>
      <Node label={rootPath} path={rootPath} value={value} depth={0} openDepth={openDepth ?? defaultOpenDepth(value)} onCopy={copyable ? onCopy : undefined} />
      <div className="jt-status" role="status" aria-live="polite">
        {status?.kind === "copied" ? (
          <span className="jt-copied">Copied <code>{status.text}</code></span>
        ) : status?.kind === "failed" ? (
          <span className="jt-failed">Couldn’t copy to the clipboard. Type <code>{status.text}</code> by hand instead.</span>
        ) : copyable ? (
          <span className="help">Click a row to copy its binding.{hasList && " For a list, copy its name and use it in a list’s Repeat."}</span>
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
