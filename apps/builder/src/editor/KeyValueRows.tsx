// Editable name/value rows (headers, parameters). Rows are keyed by their stable `rid`, so typing in a name never
// remounts the input or loses focus.
import { Plus, X } from "lucide-react";
import { addRow, removeRow, renameRow, setRowValue, type KvRow } from "../lib/sourceDraft.ts";

interface Props {
  rows: KvRow[];
  onChange: (rows: KvRow[]) => void;
  /** Problem per row id, shown under the row. */
  errors?: Record<string, string>;
  nameLabel: string;
  valueLabel: string;
  namePlaceholder: string;
  valuePlaceholder: string;
  addLabel: string;
  max?: number;
  /** Why no more rows can be added (shown instead of the add button label hint). */
  maxHint?: string;
}

export function KeyValueRows({ rows, onChange, errors = {}, nameLabel, valueLabel, namePlaceholder, valuePlaceholder, addLabel, max, maxHint }: Props) {
  const full = max !== undefined && rows.length >= max;
  return (
    <div className="kv">
      {rows.map((r) => (
        <div key={r.rid} className="kv-row">
          <input
            className={`input mono${errors[r.rid] ? " is-invalid" : ""}`} value={r.name} placeholder={namePlaceholder} spellCheck={false}
            aria-label={nameLabel} aria-invalid={errors[r.rid] ? true : undefined} onChange={(e) => onChange(renameRow(rows, r.rid, e.target.value))}
          />
          <input
            className="input mono" value={r.value} placeholder={valuePlaceholder} spellCheck={false}
            aria-label={valueLabel} onChange={(e) => onChange(setRowValue(rows, r.rid, e.target.value))}
          />
          <button type="button" className="icon-btn" aria-label={`Remove ${nameLabel.toLowerCase()}${r.name ? ` ${r.name}` : ""}`} onClick={() => onChange(removeRow(rows, r.rid))}><X size={14} /></button>
          {errors[r.rid] && <div className="help help-error kv-error" role="alert">{errors[r.rid]}</div>}
        </div>
      ))}
      <div>
        <button type="button" className="link-btn kv-add" disabled={full} onClick={() => onChange(addRow(rows, max))}>
          <Plus size={13} /> {addLabel}
        </button>
        {full && maxHint && <span className="help"> {maxHint}</span>}
      </div>
    </div>
  );
}
