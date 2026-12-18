// Property-panel sections for "On tap" (open a screen with params, or check today) and "Repeat for each" (lists from data).
import type { CheckAction, OpenAction, Repeat, TrackerSourceRef } from "@widgfred/schema";
import { Plus, X } from "lucide-react";
import { getCheck, switchTap, withCheckList, type TapMode } from "../lib/check.ts";
import { addParam, getOpen, paramEntries, removeParam, renameParam, setParam, withOpenScreen } from "../lib/screens.ts";
import type { ScopeField } from "../lib/scope.ts";
import { BindButton, NumInput, isBinding } from "./controls.tsx";
import { coerceParam } from "./DefinitionSettings.tsx";

// ------------------------------------------------------------------------------------------ On tap

export function OnTapEditor({ value, check: checkValue, screens, scope, trackers = [], repeatAs = {}, onChange, onCheck }: {
  /** The node's `open`. */
  value: unknown;
  /** The node's `check`. */
  check?: unknown;
  screens: string[];
  scope: ScopeField[];
  /** The built-in lists of the definition. */
  trackers?: TrackerSourceRef[];
  /** List id → what a repeat around the node calls that list's items (see `repeatNamesByList`). */
  repeatAs?: Record<string, string>;
  onChange: (open: OpenAction | undefined) => void;
  onCheck?: (check: CheckAction | undefined) => void;
}) {
  const open = getOpen({ open: value });
  const check = getCheck({ check: checkValue });
  const known = !open || screens.includes(open.screen);
  const both = !!open && !!check;
  const ctx = { screens, trackers, repeatAs };
  // Choosing a mode sets one action and removes the other: a node can't both open a screen and check today.
  const setMode = (mode: TapMode) => {
    const next = switchTap(mode, { open: value, check: checkValue }, ctx);
    if ("open" in next) onChange(next.open);
    if ("check" in next) onCheck?.(next.check);
  };
  return (
    <>
      <div className="field">
        <div className="field-head"><label>When tapped</label></div>
        <select
          className="input"
          aria-label="When tapped"
          value={both ? "both" : check ? "check" : open ? "open" : "nothing"}
          onChange={(e) => setMode(e.target.value as TapMode)}
        >
          <option value="nothing">Nothing</option>
          <option value="open" disabled={screens.length === 0 && !open}>Open a screen</option>
          <option value="check" disabled={trackers.length === 0 && !check}>Check today</option>
          {both && <option value="both" disabled>Open a screen and check today</option>}
        </select>
        {!open && !check && screens.length === 0 && <div className="help">Add a screen (next to the size tabs) to make this tappable.</div>}
        {!open && !check && screens.length > 0 && <div className="help">Tapping it on the phone opens a full screen of this widget’s app.</div>}
        {!check && trackers.length === 0 && <div className="help">Add a built-in list in Data &amp; settings first.</div>}
        {both && <div className="help help-error" role="alert">A layer can’t both open a screen and check today. Pick one and the other is removed.</div>}
      </div>
      {check && !both && <CheckEditor check={check} trackers={trackers} repeatAs={repeatAs} onChange={(c) => onCheck?.(c)} />}
      {open && !both && (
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

/** Which list to check, and which item: the item of the row when inside a repeat over the list, else one picked by name. */
function CheckEditor({ check, trackers, repeatAs, onChange }: {
  check: CheckAction;
  trackers: TrackerSourceRef[];
  repeatAs: Record<string, string>;
  onChange: (check: CheckAction) => void;
}) {
  const list = trackers.find((t) => t.id === check.list);
  const items = list?.tracker.items ?? [];
  const as = repeatAs[check.list];
  const ofRow = as ? `{{ ${as}.id }}` : undefined;
  const itemKnown = check.item === ofRow || items.some((i) => i.id === check.item);
  const custom = !itemKnown && check.item !== "" && isBinding(check.item);
  const missing = !itemKnown && check.item !== "" && !custom && !!list;
  return (
    <>
      <div className="field">
        <div className="field-head"><label>List</label></div>
        <select className="input" aria-label="List to check" value={check.list} onChange={(e) => onChange(withCheckList(check, e.target.value, { trackers, repeatAs }))}>
          {!list && <option value={check.list}>{check.list} (missing)</option>}
          {trackers.map((t) => <option key={t.id} value={t.id}>{t.id}</option>)}
        </select>
        {!list && <div className="help help-error">This built-in list no longer exists. Pick another one.</div>}
      </div>
      {list && (
        <div className="field">
          <div className="field-head"><label>Item</label></div>
          <select className="input" aria-label="Item to check" value={check.item} onChange={(e) => onChange({ ...check, item: e.target.value })}>
            {check.item === "" && <option value="" disabled>Choose an item</option>}
            {ofRow && <option value={ofRow}>The item of this row</option>}
            {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            {custom && <option value={check.item}>{check.item} (custom)</option>}
            {missing && <option value={check.item}>{check.item} (missing)</option>}
          </select>
          {missing
            ? <div className="help help-error">This item is no longer in the list. Pick another one.</div>
            : ofRow && check.item === ofRow
              ? <div className="help">Each copy of this row checks its own item.</div>
              : items.length === 0
                ? <div className="help">This list has no items yet. Add some in Data &amp; settings.</div>
                : <div className="help">Tapping it on the phone checks this item off for today, or takes the check off again.</div>}
        </div>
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
