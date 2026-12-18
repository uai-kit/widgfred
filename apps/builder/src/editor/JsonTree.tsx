// Collapsible JSON viewer. Clicking a key or value copies the binding `{{ path }}` for it.
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { appendIndex, appendKey, bindingOf } from "../lib/httpSource.ts";

export const MAX_ITEMS = 20;
export const MAX_KEYS = 100;

interface Props {
  value: unknown;
  /** Path of `value` in the binding scope, e.g. the source id. */
  rootPath: string;
  /** How many levels start expanded (default 1: the root). */
  openDepth?: number;
  /** When false the tree is read-only (no copying). */
  copyable?: boolean;
}

const isContainer = (v: unknown): v is object => v !== null && typeof v === "object";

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
  const key = onCopy
    ? <button type="button" className="jt-key" title={`Copy ${bindingOf(path)}`} onClick={() => onCopy(path)}>{label}</button>
    : <span className="jt-key">{label}</span>;

  if (!isContainer(value)) {
    const kind = value === null ? "null" : typeof value;
    return (
      <div className="jt-row">
        <span className="jt-gap" />
        {key}<span className="jt-colon">:</span>
        {onCopy
          ? <button type="button" className={`jt-val jt-${kind}`} title={`Copy ${bindingOf(path)}`} onClick={() => onCopy(path)}>{preview(value)}</button>
          : <span className={`jt-val jt-${kind}`}>{preview(value)}</span>}
      </div>
    );
  }

  const isArr = Array.isArray(value);
  const total = isArr ? value.length : Object.keys(value).length;
  const limit = isArr ? MAX_ITEMS : MAX_KEYS;
  return (
    <div>
      <div className="jt-row">
        <button type="button" className="jt-toggle" aria-label={open ? "Collapse" : "Expand"} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
        {key}<span className="jt-colon">:</span>
        <span className="jt-sum">{isArr ? `list · ${total} item${total === 1 ? "" : "s"}` : `${total} field${total === 1 ? "" : "s"}`}</span>
      </div>
      {open && (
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

export function JsonTree({ value, rootPath, openDepth = 1, copyable = true }: Props) {
  const [copied, setCopied] = useState<string>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const onCopy = (path: string) => {
    const text = bindingOf(path);
    if (typeof navigator !== "undefined") void navigator.clipboard?.writeText(text);
    setCopied(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(undefined), 2000);
  };

  const hasList = copyable && containsArray(value);
  return (
    <div className="json-tree">
      <Node label={rootPath} path={rootPath} value={value} depth={0} openDepth={openDepth} onCopy={copyable ? onCopy : undefined} />
      <div className="jt-status" role="status" aria-live="polite">
        {copied
          ? <span className="jt-copied">Copied <code>{copied}</code></span>
          : copyable
            ? <span className="help">Click a name or value to copy it.{hasList && " For a list, copy its name and use it in a list’s Repeat."}</span>
            : null}
      </div>
    </div>
  );
}

function containsArray(v: unknown, depth = 0): boolean {
  if (Array.isArray(v)) return true;
  if (!isContainer(v) || depth > 3) return false;
  return Object.values(v).slice(0, MAX_KEYS).some((x) => containsArray(x, depth + 1));
}
