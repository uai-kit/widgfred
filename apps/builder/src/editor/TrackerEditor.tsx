// Configure a built-in list (a tracker source): its name, how many days the heatmap shows, and a table of items.
// Each item has a name, a note, an icon and a color; items can be added, removed and reordered. The item ids are made
// from the names (see `setTrackerItem`), so nobody has to type them.
import { ICONS, TRACKER_LIMITS, type ColorLiteral, type ValidationIssue } from "@widgfred/schema";
import { ArrowDown, ArrowUp, ListChecks, Plus, Trash2, X } from "lucide-react";
import { useEffect, useId, useRef, type RefObject } from "react";
import {
  addTrackerItem, moveTrackerItem, removeTrackerItem, setTrackerItem, type DraftCheck, type TrackerDraft,
} from "../lib/sourceDraft.ts";
import { focusIndexAfterRemoval } from "../ui/focusReturn.ts";
import { LiteralPicker } from "./controls.tsx";
import { focusFirstInvalid } from "./focusInvalid.ts";
import { SourceIssues } from "./SourceIssues.tsx";

interface Props {
  draft: TrackerDraft;
  check: DraftCheck;
  originalName?: string;
  onChange: (next: TrackerDraft) => void;
  /** What the last preview found wrong with this source (shown first). */
  issues?: readonly ValidationIssue[];
  /** Goes up each time the user presses a blocked Save: focus moves to the first field with a problem. */
  attempt?: number;
  /** The name field, so the modal can focus it when a new list opens. */
  nameRef?: RefObject<HTMLInputElement | null>;
}

export function TrackerEditor({ draft, check, originalName, onChange, issues, attempt = 0, nameRef }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const uid = useId();
  // Where focus goes after the next render: adding, moving and removing rebuild the row the user was working in.
  const focusAfter = useRef<((root: HTMLElement) => HTMLElement | null) | null>(null);
  useEffect(() => {
    if (attempt > 0) focusFirstInvalid(root.current);
  }, [attempt]);
  useEffect(() => {
    const find = focusAfter.current;
    focusAfter.current = null;
    if (find && root.current) find(root.current)?.focus();
  }, [draft.items]);

  const name = draft.name.trim() || "name";
  const renamed = originalName !== undefined && draft.name.trim() !== originalName && check.name === null;
  const full = draft.items.length >= TRACKER_LIMITS.items;
  const setItems = (items: TrackerDraft["items"]) => onChange({ ...draft, items });
  const byRid = (rid: string, part: string) => (el: HTMLElement) => el.querySelector<HTMLElement>(`[data-rid="${rid}"][data-part="${part}"]`);

  const add = () => {
    const items = addTrackerItem(draft.items);
    const added = items[items.length - 1];
    if (items === draft.items || !added) return;
    focusAfter.current = byRid(added.rid, "name");
    setItems(items);
  };
  const remove = (index: number) => {
    const items = removeTrackerItem(draft.items, draft.items[index]!.rid);
    const next = items[focusIndexAfterRemoval(index, items.length)];
    focusAfter.current = next ? byRid(next.rid, "name") : (el) => el.querySelector<HTMLElement>(".kv-add");
    setItems(items);
  };
  const move = (index: number, delta: -1 | 1) => {
    const rid = draft.items[index]!.rid;
    const items = moveTrackerItem(draft.items, rid, delta);
    // The button that was pressed keeps focus, unless the row has reached the end it was heading for: then the other one.
    const at = items.findIndex((r) => r.rid === rid);
    const atEnd = delta === -1 ? at === 0 : at === items.length - 1;
    focusAfter.current = byRid(rid, (delta === -1) !== atEnd ? "up" : "down");
    setItems(items);
  };

  return (
    <div className="tracker-edit" ref={root}>
      <SourceIssues issues={issues} hint="Change the list and save; the preview runs again." />
      <div className="source-intro">
        <ListChecks size={18} />
        <div>
          <strong>Built-in list</strong>
          <div className="help">A list you type here, like habits. People check items off each day on their phone.</div>
        </div>
      </div>

      <div className="field">
        <div className="field-head"><label htmlFor="src-name">Name used in bindings</label></div>
        <input
          id="src-name" ref={nameRef} className={`input mono${check.name ? " is-invalid" : ""}`} value={draft.name} spellCheck={false}
          aria-invalid={check.name ? true : undefined} aria-describedby="src-name-help"
          onChange={(e) => onChange({ ...draft, name: e.target.value, nameTouched: true })}
        />
        {check.name
          ? <div id="src-name-help" className="help help-error" role="alert">{check.name}</div>
          : <div id="src-name-help" className="help">
              The short name you use in your widget to show this list, like <code>{`{{ ${name}.items }}`}</code>.
              {renamed && <> Layers that already use <code>{originalName}</code> won’t be renamed for you.</>}
            </div>}
      </div>

      <div className="field">
        <div className="field-head"><label htmlFor="tracker-days">Days shown</label><span className="muted small">optional</span></div>
        <input
          id="tracker-days" className={`input input-narrow${check.days ? " is-invalid" : ""}`} inputMode="numeric" value={draft.days}
          placeholder={String(TRACKER_LIMITS.defaultDays)} aria-invalid={check.days ? true : undefined} aria-describedby="tracker-days-help"
          onChange={(e) => onChange({ ...draft, days: e.target.value })}
        />
        {check.days
          ? <div id="tracker-days-help" className="help help-error" role="alert">{check.days}</div>
          : <div id="tracker-days-help" className="help">
              How many days of history a heatmap can show, from {TRACKER_LIMITS.minDays} to {TRACKER_LIMITS.maxDays}. Leave it empty for {TRACKER_LIMITS.defaultDays} (about 24 weeks).
            </div>}
      </div>

      <div className="field">
        <div className="field-head">
          <label id={`${uid}-items`}>Items</label>
          <span className="muted small">{draft.items.length} / {TRACKER_LIMITS.items}</span>
        </div>
        <p className="help">One row for each thing people check off, like a habit. Renaming an item keeps its check-ins.</p>
        <div className="tracker-table" role="group" aria-labelledby={`${uid}-items`}>
          {draft.items.length > 0 && (
            <div className="tracker-head" aria-hidden="true">
              <span>Name</span><span>Note</span><span>Icon</span><span>Color</span><span />
            </div>
          )}
          {draft.items.map((r, i) => {
            const label = `Item ${i + 1}`;
            const error = check.rows[r.rid];
            const errorId = error ? `${uid}-error-${r.rid}` : undefined;
            const what = r.name.trim() ? ` ${r.name.trim()}` : "";
            return (
              <div key={r.rid} className="tracker-row">
                <input
                  className={`input${error ? " is-invalid" : ""}`} value={r.name} placeholder="Name, like Morning Run" data-rid={r.rid} data-part="name"
                  aria-label={`${label} name`} aria-invalid={error ? true : undefined} aria-describedby={errorId}
                  onChange={(e) => setItems(setTrackerItem(draft.items, r.rid, { name: e.target.value }))}
                />
                <input
                  className="input" value={r.note} placeholder="Note (optional)" aria-label={`${label} note`} aria-describedby={errorId}
                  onChange={(e) => setItems(setTrackerItem(draft.items, r.rid, { note: e.target.value }))}
                />
                <select
                  className="input" value={r.icon} aria-label={`${label} icon`}
                  onChange={(e) => setItems(setTrackerItem(draft.items, r.rid, { icon: e.target.value }))}
                >
                  <option value="">No icon</option>
                  {ICONS.map((icon) => <option key={icon.name} value={icon.name}>{icon.name}</option>)}
                </select>
                <div className="tracker-color">
                  <LiteralPicker
                    value={r.color === "" ? undefined : (r.color as ColorLiteral)} placeholder="No color" label={`${label} color`}
                    onChange={(color) => setItems(setTrackerItem(draft.items, r.rid, { color }))}
                  />
                  {r.color !== "" && (
                    <button
                      type="button" className="icon-btn" title="Remove the color" aria-label={`Remove ${label.toLowerCase()}${what} color`}
                      onClick={() => setItems(setTrackerItem(draft.items, r.rid, { color: "" }))}
                    ><X size={13} /></button>
                  )}
                </div>
                <div className="tracker-actions">
                  <button
                    type="button" className="icon-btn" title="Move up" aria-label={`Move ${label.toLowerCase()}${what} up`}
                    data-rid={r.rid} data-part="up" disabled={i === 0} onClick={() => move(i, -1)}
                  ><ArrowUp size={14} /></button>
                  <button
                    type="button" className="icon-btn" title="Move down" aria-label={`Move ${label.toLowerCase()}${what} down`}
                    data-rid={r.rid} data-part="down" disabled={i === draft.items.length - 1} onClick={() => move(i, 1)}
                  ><ArrowDown size={14} /></button>
                  <button
                    type="button" className="icon-btn" title="Remove item" aria-label={`Remove ${label.toLowerCase()}${what}`}
                    onClick={() => remove(i)}
                  ><Trash2 size={14} /></button>
                </div>
                {error && <div id={errorId} className="help help-error tracker-error" role="alert">{error}</div>}
              </div>
            );
          })}
        </div>
        <div>
          <button type="button" className="link-btn kv-add" disabled={full} onClick={add}>
            <Plus size={13} /> Add item
          </button>
          {full && <span className="help"> A list can have up to {TRACKER_LIMITS.items} items.</span>}
        </div>
      </div>
    </div>
  );
}
