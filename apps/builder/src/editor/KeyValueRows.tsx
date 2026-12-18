// Editable name/value rows (headers, parameters). Rows are keyed by their stable `rid`, so typing in a name never
// remounts the input or loses focus. Every input has its own accessible name ("Header 2 name") and a row's error is
// tied to both its inputs.
import { Plus, X } from "lucide-react";
import { useId } from "react";
import { addRow, removeRow, renameRow, setRowValue, type KvRow } from "../lib/sourceDraft.ts";

interface Props {
  rows: KvRow[];
  onChange: (rows: KvRow[]) => void;
  /** Problem per row id, shown under the row. */
  errors?: Record<string, string>;
  /** What a row is called, capitalised and singular: "Header", "Parameter". */
  itemLabel: string;
  namePlaceholder: string;
  valuePlaceholder: string;
  addLabel: string;
  max?: number;
  /** Why no more rows can be added (shown instead of the add button label hint). */
  maxHint?: string;
}

export function KeyValueRows({ rows, onChange, errors = {}, itemLabel, namePlaceholder, valuePlaceholder, addLabel, max, maxHint }: Props) {
  const full = max !== undefined && rows.length >= max;
  const uid = useId();
  return (
    <div className="kv">
      {rows.map((r, i) => {
        const error = errors[r.rid];
        const errorId = error ? `${uid}-error-${r.rid}` : undefined;
        const label = `${itemLabel} ${i + 1}`;
        return (
          <div key={r.rid} className="kv-row">
            <input
              className={`input mono${error ? " is-invalid" : ""}`} value={r.name} placeholder={namePlaceholder} spellCheck={false}
              aria-label={`${label} name`} aria-invalid={error ? true : undefined} aria-describedby={errorId}
              onChange={(e) => onChange(renameRow(rows, r.rid, e.target.value))}
            />
            <input
              className="input mono" value={r.value} placeholder={valuePlaceholder} spellCheck={false}
              aria-label={`${label} value`} aria-describedby={errorId} onChange={(e) => onChange(setRowValue(rows, r.rid, e.target.value))}
            />
            <button
              type="button" className="icon-btn" aria-label={`Remove ${label.toLowerCase()}${r.name ? ` ${r.name}` : ""}`}
              onClick={() => onChange(removeRow(rows, r.rid))}
            ><X size={14} /></button>
            {error && <div id={errorId} className="help help-error kv-error" role="alert">{error}</div>}
          </div>
        );
      })}
      <div>
        <button type="button" className="link-btn kv-add" disabled={full} onClick={() => onChange(addRow(rows, max))}>
          <Plus size={13} /> {addLabel}
        </button>
        {full && maxHint && <span className="help"> {maxHint}</span>}
      </div>
    </div>
  );
}
