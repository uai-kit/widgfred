// "Add a list": pick a list from the data, choose what each row shows, see a small sketch, and insert it.
// Everything is decided by the pure helpers in lib/listNode.ts; this is the form around them.
import type { AuthoredNode } from "@widgfred/schema";
import { ChevronRight, Database } from "lucide-react";
import { useId, useMemo, useState, type ReactNode } from "react";
import {
  buildListNode, checkListInput, DEFAULT_WIDGET_LIMIT, itemFields, listContext, MAX_LIST_LIMIT, nonTextFields, parseLimit, sampleItems, suggestRowFields,
  uniqueItemName, type RowFields,
} from "../lib/listNode.ts";
import { evalPath, type ScopeField } from "../lib/scope.ts";
import { bareExpression, type Path } from "../lib/tree.ts";
import { FootNote } from "../ui/Common.tsx";
import type { ReturnFocus } from "../ui/focusReturn.ts";
import { CancelButton, Modal } from "../ui/Modal.tsx";

interface Props {
  /** The definition being edited (for the repeats around the insertion point). */
  def: unknown;
  /** Where it will be added, as for `insertNear`: the selected layer or a container. */
  anchor: Path;
  /** The data of the last preview, and the fields flattened from it. */
  scope: unknown;
  baseFields: ScopeField[];
  /** A list to start with, e.g. from "Show as list" in the data tree. */
  initialItems?: string;
  onAdd: (node: AuthoredNode) => void;
  onClose: () => void;
  /** Switches to the Data & settings tab (the empty state's button). */
  onOpenData: () => void;
  /** Where focus goes on close when the thing that opened this is gone (the Add menu closes when an entry is picked). */
  returnFocus?: ReturnFocus;
}

const show = (v: unknown): string => (v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
const clip = (s: string, n = 28) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function ListModal({ def, anchor, scope, baseFields, initialItems, onAdd, onClose, onOpenData, returnFocus = "[data-add-layer]" }: Props) {
  const id = useId();
  const ctx = useMemo(() => listContext(def, anchor, scope, baseFields), [def, anchor, scope, baseFields]);
  const start = initialItems ? bareExpression(initialItems) : "";
  const known = ctx.choices.some((c) => c.path === start);

  // Which list: one of the choices, or (advanced) a typed expression, which wins when it isn't empty.
  const [picked, setPicked] = useState(known ? start : "");
  const [typed, setTyped] = useState(start && !known ? start : "");
  const items = typed.trim() !== "" ? bareExpression(typed) : picked;

  // Each row: the suggestion for this list until the user changes a picker.
  const samples = useMemo(() => (items ? sampleItems(ctx.context, items, 3) : []), [ctx, items]);
  const first = samples[0];
  const fields = useMemo(() => itemFields(first), [first]);
  const suggestion = useMemo(() => suggestRowFields(first), [first]);
  const [edited, setEdited] = useState<{ list: string; rows: RowFields }>();
  const rows: RowFields = edited && edited.list === items ? edited.rows : suggestion;
  const setRow = (key: keyof RowFields, value: string) => setEdited({ list: items, rows: { ...rows, [key]: value || undefined } });

  const [name, setName] = useState(() => uniqueItemName(ctx.takenNames));
  const [limitMode, setLimitMode] = useState<"all" | "first">(ctx.inScreen ? "all" : "first");
  const [limitText, setLimitText] = useState(String(DEFAULT_WIDGET_LIMIT));

  const reason = checkListInput({
    items, name, limitMode, limitText, hasFields: fields.length > 0, title: rows.title ?? "", detail: rows.detail ?? "", value: rows.value ?? "",
  });
  const limit = parseLimit(limitMode, limitText);

  const submit = () => {
    if (reason) return;
    onAdd(buildListNode({ items, as: name, limit: limit ?? null, ...rows, inScreen: ctx.inScreen, nonText: nonTextFields(first) }));
  };

  const total = (() => {
    const v = items ? evalPath(ctx.context, items) : undefined;
    return Array.isArray(v) ? v.length : v === undefined || v === null ? 0 : 1;
  })();
  const sketchRows = samples.slice(0, typeof limit === "number" ? Math.min(3, limit) : 3);
  const plain = samples.length > 0 && typeof first !== "object";
  const shadows = ctx.takenNames.includes(name);
  const formId = `${id}-form`;

  return (
    <Modal
      title="Add a list" size="default" onClose={onClose} returnFocus={returnFocus}
      description="Shows one row for every item in a list from your data."
      footer={
        <>
          {reason && <FootNote id={`${id}-note`}>{reason}</FootNote>}
          <CancelButton />
          <button type="submit" form={formId} className="btn btn-primary" aria-disabled={reason ? true : undefined} aria-describedby={reason ? `${id}-note` : undefined}>
            Add list
          </button>
        </>
      }
    >
      <form id={formId} className="modal-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <section className="field" aria-labelledby={`${id}-which`}>
          <div className="field-head"><h3 id={`${id}-which`} className="list-heading">Which list?</h3></div>
          {ctx.choices.length === 0 ? (
            <div className="ds-empty">
              <Database size={22} />
              <strong>No lists yet</strong>
              <p>
                A list comes from your data. First add a data source: open <strong>Data &amp; settings</strong>, press <strong>Add data source</strong>,
                then press <strong>Test request</strong>. Every list in the answer shows up here.
              </p>
              <button type="button" className="btn" onClick={onOpenData}>Open Data &amp; settings</button>
            </div>
          ) : (
            <div className="list-choices" role="radiogroup" aria-labelledby={`${id}-which`}>
              {ctx.choices.map((c) => (
                <label key={c.path} className="list-choice">
                  <input
                    type="radio" name="list-choice" value={c.path} checked={typed.trim() === "" && picked === c.path}
                    onChange={() => { setPicked(c.path); setTyped(""); }}
                  />
                  <code>{c.path}</code>
                  <span className="chip chip-array">{c.sample}</span>
                </label>
              ))}
            </div>
          )}
          <details className="disclosure list-advanced" open={typed !== "" ? true : undefined}>
            <summary><ChevronRight size={14} className="disclosure-chevron" /> <span>Advanced: type your own list</span></summary>
            <div className="disclosure-body">
              <input
                className={`input mono${typed.trim() !== "" ? " input-bound" : ""}`} aria-label="List expression" spellCheck={false}
                placeholder="{{ result.data.items }}" value={typed} onChange={(e) => setTyped(e.target.value)}
              />
              <div className="help">Any expression that gives a list, like <code>{"{{ news.items[type = 'top'] }}"}</code>. It wins over the choice above.</div>
            </div>
          </details>
        </section>

        {items !== "" && (
          <>
            <section className="field" aria-labelledby={`${id}-count`}>
              <div className="field-head"><h3 id={`${id}-count`} className="list-heading">How many to show</h3></div>
              <div className="limit-row">
                <label className="radio-row">
                  <input type="radio" name="limit-mode" value="all" checked={limitMode === "all"} onChange={() => setLimitMode("all")} /> All
                </label>
                <label className="radio-row">
                  <input type="radio" name="limit-mode" value="first" checked={limitMode === "first"} onChange={() => setLimitMode("first")} /> Only the first
                </label>
                <input
                  className="input input-narrow" inputMode="numeric" aria-label="Number of items" value={limitText} disabled={limitMode === "all"}
                  aria-invalid={limitMode === "first" && limit === undefined ? true : undefined} onChange={(e) => setLimitText(e.target.value)}
                />
              </div>
              <div className="help">
                Tip: widgets are small, so only the first few rows fit (we start with {DEFAULT_WIDGET_LIMIT}). Screens scroll, so they can show all of them.
                Pick a whole number from 1 to {MAX_LIST_LIMIT}.
              </div>
            </section>

            <section className="field" aria-labelledby={`${id}-rows`}>
              <div className="field-head"><h3 id={`${id}-rows`} className="list-heading">Each row shows</h3></div>
              {fields.length > 0 ? (
                <div className="row-pickers">
                  <RowPicker label="Title" fields={fields} value={rows.title} onChange={(v) => setRow("title", v)} />
                  <RowPicker label="Detail" fields={fields} value={rows.detail} onChange={(v) => setRow("detail", v)} />
                  <RowPicker label="Value (right side)" aria={"Value"} fields={fields} value={rows.value} onChange={(v) => setRow("value", v)} />
                </div>
              ) : (
                <div className="help">
                  {plain
                    ? "Each item is a single value, so each row shows the item itself."
                    : "We can’t see inside this list yet (it may be empty, or not tested). Each row will show the item itself. Press Test request on your data source to load it."}
                </div>
              )}
              {fields.length > 0 && <div className="help">Leave a picker on None to skip it. We picked a starting point from the first item.</div>}
            </section>

            <section className="field">
              <div className="field-head"><label htmlFor={`${id}-name`} className="list-heading">Call each one</label></div>
              <input
                id={`${id}-name`} className="input input-narrow mono" aria-label="Item name" value={name} spellCheck={false}
                aria-invalid={name !== "" && reason?.includes("name") ? true : undefined}
                onChange={(e) => setName(e.target.value.replace(/[^A-Za-z0-9_]/g, ""))}
              />
              <div className="help">
                The short name used inside each row, like <code>{`{{ ${name || "item"}.${rows.title ?? "title"} }}`}</code>. You rarely need to change it.
                {shadows && <> “{name}” is already used by an outer list or a data source, so this one would hide it.</>}
              </div>
            </section>

            <section className="field" aria-labelledby={`${id}-sketch`}>
              <div className="field-head"><h3 id={`${id}-sketch`} className="list-heading">Sketch</h3></div>
              {sketchRows.length > 0 ? (
                <>
                  <div className="list-sketch" role="group" aria-label="Sketch of the first rows">
                    {sketchRows.map((item, i) => {
                      const title = plain || (!rows.title && !rows.detail && !rows.value) ? show(item) : rows.title ? show(evalPath(item, rows.title)) : "";
                      const detail = rows.detail ? show(evalPath(item, rows.detail)) : "";
                      const value = rows.value ? show(evalPath(item, rows.value)) : "";
                      return (
                        <div key={i} className="ls-row">
                          <div className="ls-text">
                            {title !== "" && <div className="ls-title">{clip(title, 40)}</div>}
                            {detail !== "" && <div className="ls-detail">{clip(detail, 40)}</div>}
                          </div>
                          {value !== "" && <div className="ls-value">{clip(value, 12)}</div>}
                        </div>
                      );
                    })}
                  </div>
                  <div className="help">
                    A rough sketch of the first {sketchRows.length} of {total} item{total === 1 ? "" : "s"}. Your {ctx.inScreen ? "screen" : "widget"} will look a little different.
                  </div>
                </>
              ) : (
                <div className="help">Nothing to sketch yet: this list has no items in the preview data.</div>
              )}
            </section>
          </>
        )}
      </form>
    </Modal>
  );
}

function RowPicker({ label, aria, fields, value, onChange }: {
  label: string;
  aria?: string;
  fields: ScopeField[];
  value: string | undefined;
  onChange: (v: string) => void;
}): ReactNode {
  const id = useId();
  return (
    <div className="row-picker">
      <label htmlFor={id} className="inline-label">{label}</label>
      <select id={id} className="input" aria-label={aria ?? label} value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
        <option value="">None</option>
        {fields.map((f) => <option key={f.path} value={f.path}>{f.path} · {clip(f.sample, 24)}</option>)}
      </select>
    </div>
  );
}
