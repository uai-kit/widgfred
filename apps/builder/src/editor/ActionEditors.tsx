// Property-panel sections for "On tap" (open a screen with params, check today, or change a value) and "Repeat for each"
// (lists from data). A node has one tap action.
import type { ChangeAction, CheckAction, OpenAction, Repeat, StoreSourceRef, TrackerSourceRef } from "@widgfred/schema";
import { Plus, X } from "lucide-react";
import { useId, useState } from "react";
import {
  changeChoice, changeKinds, changeOptions, getChange, parseAmount, withChangeChoice, withChangeItem, withChangeStore, type ChangeOp,
} from "../lib/change.ts";
import { getCheck, switchTap, withCheckList, type TapMode } from "../lib/check.ts";
import { addParam, getOpen, paramEntries, removeParam, renameParam, setParam, withOpenScreen } from "../lib/screens.ts";
import type { ScopeField } from "../lib/scope.ts";
import { BindButton, NumInput, isBinding } from "./controls.tsx";
import { coerceParam } from "./DefinitionSettings.tsx";

// ------------------------------------------------------------------------------------------ On tap

export function OnTapEditor({
  value, check: checkValue, change: changeValue, screens, scope, trackers = [], stores = [], repeatAs = {}, onChange, onCheck, onChangeValue,
}: {
  /** The node's `open`. */
  value: unknown;
  /** The node's `check`. */
  check?: unknown;
  /** The node's `change`. */
  change?: unknown;
  screens: string[];
  scope: ScopeField[];
  /** The built-in lists of the definition. */
  trackers?: TrackerSourceRef[];
  /** The built-in values of the definition. */
  stores?: StoreSourceRef[];
  /** List or store id → what a repeat around the node calls its items (see `repeatNamesByList`). */
  repeatAs?: Record<string, string>;
  onChange: (open: OpenAction | undefined) => void;
  onCheck?: (check: CheckAction | undefined) => void;
  onChangeValue?: (change: ChangeAction | undefined) => void;
}) {
  const open = getOpen({ open: value });
  const check = getCheck({ check: checkValue });
  const change = getChange({ change: changeValue });
  const known = !open || screens.includes(open.screen);
  const actions = [open && "open a screen", check && "check today", change && "change a value"].filter((a): a is string => !!a);
  const many = actions.length > 1;
  const ctx = { screens, trackers, stores, repeatAs };
  // Choosing a mode sets one action and removes the others: a node has one tap action.
  const setMode = (mode: TapMode) => {
    const next = switchTap(mode, { open: value, check: checkValue, change: changeValue }, ctx);
    if ("open" in next) onChange(next.open);
    if ("check" in next) onCheck?.(next.check);
    if ("change" in next) onChangeValue?.(next.change);
  };
  return (
    <>
      <div className="field">
        <div className="field-head"><label>When tapped</label></div>
        <select
          className="input"
          aria-label="When tapped"
          value={many ? "both" : change ? "change" : check ? "check" : open ? "open" : "nothing"}
          onChange={(e) => setMode(e.target.value as TapMode)}
        >
          <option value="nothing">Nothing</option>
          <option value="open" disabled={screens.length === 0 && !open}>Open a screen</option>
          <option value="check" disabled={trackers.length === 0 && !check}>Check today</option>
          <option value="change" disabled={stores.length === 0 && !change}>Change a value</option>
          {many && <option value="both" disabled>{capitalised(sentence(actions, "and"))}</option>}
        </select>
        {!open && !check && !change && screens.length === 0 && <div className="help">Add a screen (next to the size tabs) to make this tappable.</div>}
        {!open && !check && !change && screens.length > 0 && <div className="help">Tapping it on the phone opens a full screen of this widget’s app.</div>}
        {!check && trackers.length === 0 && <div className="help">Add a built-in list in Data &amp; settings first.</div>}
        {!change && stores.length === 0 && <div className="help">Add built-in values in Data &amp; settings first.</div>}
        {many && (
          <div className="help help-error" role="alert">
            A layer can’t {actions.length === 2 ? `both ${actions[0]} and ${actions[1]}` : `${sentence(actions, "and")} at once`}. Pick one and the {actions.length === 2 ? "other is" : "others are"} removed.
          </div>
        )}
      </div>
      {check && !many && <CheckEditor check={check} trackers={trackers} repeatAs={repeatAs} onChange={(c) => onCheck?.(c)} />}
      {change && !many && <ChangeEditor change={change} stores={stores} repeatAs={repeatAs} onChange={(c) => onChangeValue?.(c)} />}
      {open && !many && (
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

/** "open a screen, check today and change a value" */
function sentence(parts: string[], joiner: string): string {
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} ${joiner} ${parts[parts.length - 1]}` : parts[0] ?? "";
}
const capitalised = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const CLEAR_LABEL = { choice: "Clear today’s choice", date: "Clear the date", both: "Clear the value" } as const;

/** Which built-in values to change, which item, and what to do with it. */
function ChangeEditor({ change, stores, repeatAs, onChange }: {
  change: ChangeAction;
  stores: StoreSourceRef[];
  repeatAs: Record<string, string>;
  onChange: (change: ChangeAction) => void;
}) {
  const uid = useId();
  const store = stores.find((s) => s.id === change.store);
  const items = store?.store.items ?? [];
  const as = repeatAs[change.store];
  const ofRow = as ? `{{ ${as}.id }}` : undefined;
  const itemKnown = change.item === ofRow || items.some((i) => i.id === change.item);
  const custom = !itemKnown && change.item !== "" && isBinding(change.item);
  const missing = !itemKnown && change.item !== "" && !custom && !!store;
  const kinds = changeKinds(store, change.item);
  const options = changeOptions(store, change.item);
  const choice = changeChoice(change);
  const amountNeeded = choice.op === "add" || choice.op === "remove";
  const clearLabel = kinds.includes("choice") && kinds.includes("date") ? CLEAR_LABEL.both : kinds.includes("date") ? CLEAR_LABEL.date : CLEAR_LABEL.choice;
  const set = (op: ChangeOp, v?: number | string) => onChange(withChangeChoice(change, op, v));
  const pickOp = (op: ChangeOp) => set(op, op === "log" ? options[0]?.id ?? "" : choice.amount);
  const amount = Math.abs(choice.amount);
  // What the user is typing in Amount; only whole numbers of 1 or more reach the definition (empty is allowed while typing).
  const [amountDraft, setAmountDraft] = useState<string | null>(null);
  // Typed text that isn't an amount (e.g. 0 or 1.5) is flagged until it's fixed or the field loses focus; empty is fine while typing.
  const amountInvalid = amountDraft !== null && amountDraft.trim() !== "" && parseAmount(amountDraft) === undefined;
  return (
    <>
      <div className="field">
        <div className="field-head"><label htmlFor={`${uid}-store`}>Values</label></div>
        <select
          id={`${uid}-store`} className="input" aria-label="Values to change" value={change.store}
          onChange={(e) => onChange(withChangeStore(change, e.target.value, { stores, repeatAs }))}
        >
          {!store && <option value={change.store}>{change.store} (missing)</option>}
          {stores.map((s) => <option key={s.id} value={s.id}>{s.id}</option>)}
        </select>
        {!store && <div className="help help-error">These built-in values no longer exist. Pick another set.</div>}
      </div>
      {store && (
        <>
          <div className="field">
            <div className="field-head"><label htmlFor={`${uid}-item`}>Item</label></div>
            <select
              id={`${uid}-item`} className="input" aria-label="Item to change" value={change.item}
              onChange={(e) => onChange(withChangeItem(change, e.target.value, store))}
            >
              {change.item === "" && <option value="" disabled>Choose an item</option>}
              {ofRow && <option value={ofRow}>The item of this row</option>}
              {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
              {custom && <option value={change.item}>{change.item} (custom)</option>}
              {missing && <option value={change.item}>{change.item} (missing)</option>}
            </select>
            {missing
              ? <div className="help help-error">This item is no longer in these values. Pick another one.</div>
              : ofRow && change.item === ofRow
                ? <div className="help">Each copy of this row changes its own item.</div>
                : items.length === 0 ? <div className="help">These values have no items yet. Add some in Data &amp; settings.</div> : null}
          </div>
          <div className="field">
            <div className="field-head"><label htmlFor={`${uid}-op`}>What to do</label></div>
            <select id={`${uid}-op`} className="input" aria-label="What to do" value={choice.op} onChange={(e) => pickOp(e.target.value as ChangeOp)}>
              {kinds.includes("count") && <option value="add">Add to the number</option>}
              {kinds.includes("count") && <option value="remove">Take away from the number</option>}
              {kinds.includes("choice") && <option value="log">Log an option</option>}
              {(kinds.includes("choice") || kinds.includes("date")) && <option value="clear">{clearLabel}</option>}
              {kinds.includes("date") && <option value="today">Reset to today</option>}
            </select>
            <div className="help">{HELP[choice.op]}</div>
          </div>
          {amountNeeded && (
            <div className="field">
              <div className="field-head"><label htmlFor={`${uid}-amount`}>Amount</label></div>
              <input
                id={`${uid}-amount`} className={`input input-narrow${amountInvalid ? " is-invalid" : ""}`} inputMode="numeric" aria-label="Amount"
                aria-describedby={`${uid}-amount-help`} aria-invalid={amountInvalid ? true : undefined}
                value={amountDraft ?? String(amount)}
                onChange={(e) => {
                  setAmountDraft(e.target.value);
                  const n = parseAmount(e.target.value);
                  if (n !== undefined) set(choice.op, n);
                }}
                onBlur={() => setAmountDraft(null)}
              />
              <div className={amountInvalid ? "help help-error" : "help"} id={`${uid}-amount-help`}>A whole number, 1 or more.</div>
            </div>
          )}
          {choice.op === "log" && (
            <div className="field">
              <div className="field-head"><label htmlFor={`${uid}-option`}>Option</label></div>
              <select id={`${uid}-option`} className="input" aria-label="Option to log" value={choice.option} onChange={(e) => set("log", e.target.value)}>
                {!options.some((o) => o.id === choice.option) && <option value={choice.option}>{choice.option === "" ? "Choose an option" : `${choice.option} (missing)`}</option>}
                {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
              {options.length === 0 && <div className="help">This item has no options yet. Add some in Data &amp; settings.</div>}
            </div>
          )}
        </>
      )}
    </>
  );
}

const HELP: Record<ChangeOp, string> = {
  add: "Each tap adds this amount to today’s number, up to its highest value.",
  remove: "Each tap takes this amount off today’s number. It never goes below 0.",
  log: "Tapping it saves this option as today’s choice.",
  clear: "Tapping it empties the value, so it shows as not set.",
  today: "Tapping it sets the date to the day the person taps.",
};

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
