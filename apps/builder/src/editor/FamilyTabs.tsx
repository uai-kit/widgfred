import { FAMILIES, type Family, type WidgetDefinition } from "@widgfred/schema";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { definedFamilies } from "../lib/definition.ts";
import { Popover } from "./controls.tsx";
import { FAMILY_NAMES } from "./nodeSpec.ts";

interface Props {
  def: WidgetDefinition;
  /** null while a screen is being edited */
  family: Family | null;
  onSelect: (f: Family) => void;
  onAdd: (family: Family, copyFrom: Family) => void;
  onRemove: (family: Family) => void;
}

export function FamilyTabs({ def, family, onSelect, onAdd, onRemove }: Props) {
  const defined = definedFamilies(def);
  const missing = FAMILIES.filter((f) => !defined.includes(f));
  const [target, setTarget] = useState<Family | "">("");
  const [from, setFrom] = useState<Family | "">("");
  return (
    <div className="family-tabs" role="tablist">
      {defined.map((f) => (
        <div key={f} className={`family-tab${f === family ? " is-on" : ""}`}>
          <button role="tab" aria-selected={f === family} onClick={() => onSelect(f)}>{FAMILY_NAMES[f]}</button>
          {defined.length > 1 && f === family && (
            <button
              className="tab-x" title={`Remove the ${FAMILY_NAMES[f]} size`} aria-label={`Remove ${FAMILY_NAMES[f]}`}
              onClick={() => confirm(`Remove the ${FAMILY_NAMES[f]} layout from this widget?`) && onRemove(f)}
            ><X size={12} /></button>
          )}
        </div>
      ))}
      {missing.length > 0 && (
        <Popover
          trigger={(_, t) => (
            <button className="family-add" onClick={() => { setTarget(missing[0]!); setFrom(family ?? defined[0] ?? "systemSmall"); t(); }}>
              <Plus size={13} /> Add size
            </button>
          )}
        >
          {(close) => (
            <div className="add-family">
              <div className="field">
                <div className="field-head"><label>New size</label></div>
                <select className="input" value={target} onChange={(e) => setTarget(e.target.value as Family)}>
                  {missing.map((f) => <option key={f} value={f}>{FAMILY_NAMES[f]}</option>)}
                </select>
              </div>
              <div className="field">
                <div className="field-head"><label>Start from a copy of</label></div>
                <select className="input" value={from} onChange={(e) => setFrom(e.target.value as Family)}>
                  {defined.map((f) => <option key={f} value={f}>{FAMILY_NAMES[f]}</option>)}
                </select>
              </div>
              <button className="btn btn-primary btn-small" disabled={!target || !from} onClick={() => { onAdd(target as Family, from as Family); close(); }}>
                Add {target ? FAMILY_NAMES[target as Family] : ""}
              </button>
            </div>
          )}
        </Popover>
      )}
    </div>
  );
}
