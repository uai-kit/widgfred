// Property-panel sections for "On tap" (open a screen with params) and "Repeat for each" (lists from data).
import type { OpenAction, Repeat } from "@widgfred/schema";
import { Plus, X } from "lucide-react";
import { addParam, getOpen, paramEntries, removeParam, renameParam, setParam, withOpenScreen } from "../lib/screens.ts";
import type { ScopeField } from "../lib/scope.ts";
import { BindButton, NumInput, isBinding } from "./controls.tsx";
import { coerceParam } from "./DefinitionSettings.tsx";

// ------------------------------------------------------------------------------------------ On tap

export function OnTapEditor({ value, screens, scope, onChange }: {
  value: unknown;
  screens: string[];
  scope: ScopeField[];
  onChange: (open: OpenAction | undefined) => void;
}) {
  const open = getOpen({ open: value });
  const known = !open || screens.includes(open.screen);
  return (
    <>
      <div className="field">
        <div className="field-head"><label>When tapped</label></div>
        <select
          className="input"
          aria-label="When tapped"
          value={open ? "open" : "nothing"}
          onChange={(e) => onChange(e.target.value === "open" ? withOpenScreen(undefined, screens[0] ?? "") : undefined)}
        >
          <option value="nothing">Nothing</option>
          <option value="open" disabled={screens.length === 0 && !open}>Open screen</option>
        </select>
        {!open && screens.length === 0 && <div className="help">Add a screen (next to the size tabs) to make this tappable.</div>}
        {!open && screens.length > 0 && <div className="help">Tapping it on the phone opens a full screen of this widget’s app.</div>}
      </div>
      {open && (
        <>
          <div className="field">
            <div className="field-head"><label>Screen</label></div>
            <select className="input" aria-label="Screen to open" value={open.screen} onChange={(e) => onChange(withOpenScreen(open, e.target.value))}>
              {!known && <option value={open.screen}>{open.screen} (missing)</option>}
              {screens.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            {!known && <div className="help help-error">This screen no longer exists. Pick another one.</div>}
          </div>
          <ParamsEditor open={open} scope={scope} onChange={onChange} />
        </>
      )}
    </>
  );
}

function ParamsEditor({ open, scope, onChange }: { open: OpenAction; scope: ScopeField[]; onChange: (o: OpenAction) => void }) {
  const entries = paramEntries(open);
  return (
    <div className="field">
      <div className="field-head"><label>Information to pass</label></div>
      {entries.length === 0 && <div className="help">The screen can read these as <code>{"{{ params.name }}"}</code>, for example the id of the tapped story.</div>}
      {entries.map(([key, val], i) => (
        <div className="param-row" key={i}>
          <input
            className="input input-small param-key"
            aria-label="Name"
            placeholder="name"
            defaultValue={key}
            key={key}
            spellCheck={false}
            onBlur={(e) => onChange(renameParam(open, key, e.target.value))}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
          <input
            className={`input input-small param-value${isBinding(val) ? " input-bound" : ""}`}
            aria-label="Value"
            placeholder="value or {{ data }}"
            value={String(val)}
            spellCheck={false}
            onChange={(e) => onChange(setParam(open, key, coerceParam(e.target.value)))}
          />
          <BindButton fields={scope} onPick={(path) => onChange(setParam(open, key, `{{ ${path} }}`))} />
          <button type="button" className="icon-btn" title="Remove" aria-label={`Remove ${key}`} onClick={() => onChange(removeParam(open, key))}><X size={14} /></button>
        </div>
      ))}
      <button type="button" className="btn btn-small btn-ghost param-add" onClick={() => onChange(addParam(open))}><Plus size={13} /> Add information</button>
    </div>
  );
}

// ------------------------------------------------------------------------------------- Repeat

export const repeatHint = (as = "item") => `children are repeated for each item; use {{ ${as}.… }}`;

export function RepeatEditor({ value, scope, onChange }: {
  value: unknown;
  scope: ScopeField[];
  onChange: (repeat: Repeat | undefined) => void;
}) {
  const rep = value && typeof value === "object" && !Array.isArray(value) ? (value as Partial<Repeat>) : undefined;
  const items = typeof rep?.items === "string" ? rep.items : "";
  const lists = scope.filter((f) => f.type === "array");
  // When the scope knows lists, only offer those; otherwise (no data yet) offer everything.
  const pickable = lists.length > 0 ? lists : scope;
  const set = (patch: Partial<Repeat>) => {
    const next = { ...rep, ...patch } as Repeat;
    const clean: Repeat = { items: next.items ?? "" };
    if (next.as) clean.as = next.as;
    if (next.limit !== undefined) clean.limit = next.limit;
    onChange(clean);
  };
  return (
    <>
      <div className="field">
        <div className="field-head">
          <label>Items</label>
          <BindButton fields={pickable} onPick={(path) => set({ items: `{{ ${path} }}` })} />
        </div>
        <div className="bound-row">
          <input
            className={`input${items ? " input-bound" : ""}`}
            aria-label="Items"
            placeholder="{{ news.items }}"
            value={items}
            spellCheck={false}
            onChange={(e) => (e.target.value === "" && !rep?.as && rep?.limit === undefined ? onChange(undefined) : set({ items: e.target.value }))}
          />
          {rep && <button type="button" className="icon-btn" title="Stop repeating" aria-label="Stop repeating" onClick={() => onChange(undefined)}><X size={14} /></button>}
        </div>
        {rep ? <div className="help">{repeatHint(rep.as || "item")}</div> : <div className="help">Pick a list from your data to show one copy of the children per item.</div>}
      </div>
      {rep && (
        <>
          <div className="field">
            <div className="field-head"><label>Call each one</label></div>
            <input
              className="input"
              aria-label="Item name"
              placeholder="item"
              value={rep.as ?? ""}
              spellCheck={false}
              onChange={(e) => set({ as: e.target.value.replace(/[^A-Za-z0-9_]/g, "") || undefined })}
            />
            <div className="help">The name to use in bindings. Default: <code>item</code> (and <code>index</code> counts from 0).</div>
          </div>
          <div className="field">
            <div className="field-head"><label>Maximum items</label></div>
            <NumInput value={rep.limit} min={1} placeholder="No limit" onChange={(v) => set({ limit: typeof v === "number" ? Math.max(1, Math.floor(v)) : undefined })} />
          </div>
        </>
      )}
    </>
  );
}
