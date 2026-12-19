// Configure built-in values (a store source): its name, how many days of history it keeps, and a list of items.
// Each item is a number to add to (count), one choice a day (choice) or a date, with a name, note, icon and color. Items
// can be added, removed and reordered. Item and option ids are made from the names (see `setStoreItem`), so nobody has
// to type them.
import { ICONS, STORE_LIMITS, type ColorLiteral, type StoreKind, type ValidationIssue } from "@widgfred/schema";
import { ArrowDown, ArrowUp, Hash, Plus, Trash2, X } from "lucide-react";
import { useEffect, useId, useRef, type RefObject } from "react";
import {
  addStoreItem, addStoreOption, moveStoreItem, removeStoreItem, removeStoreOption, setStoreItem, setStoreOption,
  type DraftCheck, type StoreDraft,
} from "../lib/sourceDraft.ts";
import { focusIndexAfterRemoval } from "../ui/focusReturn.ts";
import { LiteralPicker } from "./controls.tsx";
import { focusFirstInvalid } from "./focusInvalid.ts";
import { SourceIssues } from "./SourceIssues.tsx";

interface Props {
  draft: StoreDraft;
  check: DraftCheck;
  originalName?: string;
  onChange: (next: StoreDraft) => void;
  /** What the last preview found wrong with this source (shown first). */
  issues?: readonly ValidationIssue[];
  /** Goes up each time the user presses a blocked Save: focus moves to the first field with a problem. */
  attempt?: number;
  /** The name field, so the modal can focus it when new values open. */
  nameRef?: RefObject<HTMLInputElement | null>;
}

const KIND_LABEL: Record<StoreKind, string> = { count: "Number you add to", choice: "One choice a day", date: "A date" };
const KIND_HELP: Record<StoreKind, string> = {
  count: "Starts at 0 every day, like glasses of water. An optional goal tells people when they are done.",
  choice: "People pick one option a day, like a mood. The last days show in a history.",
  date: "One day that stays until it is changed, like the day someone quit smoking or a trip.",
};

export function StoreEditor({ draft, check, originalName, onChange, issues, attempt = 0, nameRef }: Props) {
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
  const full = draft.items.length >= STORE_LIMITS.items;
  const setItems = (items: StoreDraft["items"]) => onChange({ ...draft, items });
  const byRid = (rid: string, part: string) => (el: HTMLElement) => el.querySelector<HTMLElement>(`[data-rid="${rid}"][data-part="${part}"]`);

  const add = () => {
    const items = addStoreItem(draft.items);
    const added = items[items.length - 1];
    if (items === draft.items || !added) return;
    focusAfter.current = byRid(added.rid, "name");
    setItems(items);
  };
  const remove = (index: number) => {
    const items = removeStoreItem(draft.items, draft.items[index]!.rid);
    const next = items[focusIndexAfterRemoval(index, items.length)];
    focusAfter.current = next ? byRid(next.rid, "name") : (el) => el.querySelector<HTMLElement>(".kv-add");
    setItems(items);
  };
  const move = (index: number, delta: -1 | 1) => {
    const rid = draft.items[index]!.rid;
    const items = moveStoreItem(draft.items, rid, delta);
    // The button that was pressed keeps focus, unless the row has reached the end it was heading for: then the other one.
    const at = items.findIndex((r) => r.rid === rid);
    const atEnd = delta === -1 ? at === 0 : at === items.length - 1;
    focusAfter.current = byRid(rid, (delta === -1) !== atEnd ? "up" : "down");
    setItems(items);
  };

  return (
    <div className="tracker-edit store-edit" ref={root}>
      <SourceIssues issues={issues} hint="Change the values and save; the preview runs again." />
      <div className="source-intro">
        <Hash size={18} />
        <div>
          <strong>Built-in values</strong>
          <div className="help">A counter, a choice or a date you keep here, like glasses of water, a mood or days since something. People change them with a tap.</div>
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
              The short name you use in your widget to show these values, like <code>{`{{ ${name}.items }}`}</code>.
              {renamed && <> Layers that already use <code>{originalName}</code> won’t be renamed for you.</>}
            </div>}
      </div>

      <div className="field">
        <div className="field-head"><label htmlFor="store-days">Days shown</label><span className="muted small">optional</span></div>
        <input
          id="store-days" className={`input input-narrow${check.days ? " is-invalid" : ""}`} inputMode="numeric" value={draft.days}
          placeholder={String(STORE_LIMITS.defaultDays)} aria-invalid={check.days ? true : undefined} aria-describedby="store-days-help"
          onChange={(e) => onChange({ ...draft, days: e.target.value })}
        />
        {check.days
          ? <div id="store-days-help" className="help help-error" role="alert">{check.days}</div>
          : <div id="store-days-help" className="help">
              How many days of history a chart or a row of dots can show, from {STORE_LIMITS.minDays} to {STORE_LIMITS.maxDays}. Leave it empty for {STORE_LIMITS.defaultDays} (5 weeks).
            </div>}
      </div>

      <div className="field">
        <div className="field-head">
          <label id={`${uid}-items`}>Items</label>
          <span className="muted small">{draft.items.length} / {STORE_LIMITS.items}</span>
        </div>
        <p className="help">One block for each thing people keep track of. Renaming an item keeps its saved values.</p>
        <div className="store-items" role="group" aria-labelledby={`${uid}-items`}>
          {draft.items.map((r, i) => {
            const label = `Item ${i + 1}`;
            const lower = label.toLowerCase();
            const error = check.rows[r.rid];
            const errorId = error ? `${uid}-error-${r.rid}` : undefined;
            const what = r.name.trim() ? ` ${r.name.trim()}` : "";
            const fid = (part: string) => `${uid}-${r.rid}-${part}`;
            const set = (patch: Parameters<typeof setStoreItem>[2]) => setItems(setStoreItem(draft.items, r.rid, patch));
            return (
              <div key={r.rid} className="store-item">
                <div className="store-item-head">
                  <strong className="store-item-title">{label}{what}</strong>
                  <div className="tracker-actions">
                    <button
                      type="button" className="icon-btn" title="Move up" aria-label={`Move ${lower}${what} up`}
                      data-rid={r.rid} data-part="up" disabled={i === 0} onClick={() => move(i, -1)}
                    ><ArrowUp size={14} /></button>
                    <button
                      type="button" className="icon-btn" title="Move down" aria-label={`Move ${lower}${what} down`}
                      data-rid={r.rid} data-part="down" disabled={i === draft.items.length - 1} onClick={() => move(i, 1)}
                    ><ArrowDown size={14} /></button>
                    <button
                      type="button" className="icon-btn" title="Remove item" aria-label={`Remove ${lower}${what}`}
                      onClick={() => remove(i)}
                    ><Trash2 size={14} /></button>
                  </div>
                </div>
                <div className="store-grid">
                  <div className="store-cell">
                    <label htmlFor={fid("name")}>Name</label>
                    <input
                      id={fid("name")} className={`input${error ? " is-invalid" : ""}`} value={r.name} placeholder="Name, like Glasses of water"
                      data-rid={r.rid} data-part="name" aria-label={`${label} name`} aria-invalid={error ? true : undefined} aria-describedby={errorId}
                      onChange={(e) => set({ name: e.target.value })}
                    />
                  </div>
                  <div className="store-cell">
                    <label htmlFor={fid("kind")}>Kind</label>
                    <select
                      id={fid("kind")} className="input" value={r.kind} aria-label={`${label} kind`} aria-describedby={fid("kind-help")}
                      onChange={(e) => set({ kind: e.target.value as StoreKind })}
                    >
                      {(Object.keys(KIND_LABEL) as StoreKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                    </select>
                  </div>
                  <div className="store-cell">
                    <label htmlFor={fid("note")}>Note</label>
                    <input
                      id={fid("note")} className="input" value={r.note} placeholder="Note (optional)" aria-label={`${label} note`} aria-describedby={errorId}
                      onChange={(e) => set({ note: e.target.value })}
                    />
                  </div>
                  <div className="store-cell">
                    <label htmlFor={fid("icon")}>Icon</label>
                    <select id={fid("icon")} className="input" value={r.icon} aria-label={`${label} icon`} onChange={(e) => set({ icon: e.target.value })}>
                      <option value="">No icon</option>
                      {ICONS.map((icon) => <option key={icon.name} value={icon.name}>{icon.name}</option>)}
                    </select>
                  </div>
                  <div className="store-cell">
                    <span className="store-cell-label">Color</span>
                    <div className="tracker-color">
                      <LiteralPicker
                        value={r.color === "" ? undefined : (r.color as ColorLiteral)} placeholder="No color" label={`${label} color`}
                        onChange={(color) => set({ color })}
                      />
                      {r.color !== "" && (
                        <button
                          type="button" className="icon-btn" title="Remove the color" aria-label={`Remove ${lower}${what} color`}
                          onClick={() => set({ color: "" })}
                        ><X size={13} /></button>
                      )}
                    </div>
                  </div>
                </div>
                <div id={fid("kind-help")} className="help">{KIND_HELP[r.kind]}</div>

                {r.kind === "count" && (
                  <div className="store-grid">
                    <div className="store-cell">
                      <label htmlFor={fid("goal")}>Goal <span className="muted small">optional</span></label>
                      <input
                        id={fid("goal")} className="input input-narrow" inputMode="numeric" value={r.goal} placeholder="No goal" aria-label={`${label} goal`}
                        aria-invalid={error && /Goal/.test(error) ? true : undefined} aria-describedby={errorId} onChange={(e) => set({ goal: e.target.value })}
                      />
                    </div>
                    <div className="store-cell">
                      <label htmlFor={fid("max")}>Highest value <span className="muted small">optional</span></label>
                      <input
                        id={fid("max")} className="input input-narrow" inputMode="numeric" value={r.max} placeholder={String(STORE_LIMITS.defaultMax)}
                        aria-label={`${label} highest value`} aria-invalid={error && /Highest/.test(error) ? true : undefined} aria-describedby={errorId}
                        onChange={(e) => set({ max: e.target.value })}
                      />
                    </div>
                  </div>
                )}

                {r.kind === "date" && (
                  <div className="store-grid">
                    <div className="store-cell">
                      <label htmlFor={fid("date")}>Date <span className="muted small">optional</span></label>
                      <input
                        id={fid("date")} className="input input-narrow" type="date" value={r.date} aria-label={`${label} date`}
                        aria-invalid={error && /Date/.test(error) ? true : undefined} aria-describedby={`${fid("date-help")}${errorId ? ` ${errorId}` : ""}`}
                        onChange={(e) => set({ date: e.target.value })}
                      />
                      <div id={fid("date-help")} className="help">Used until someone sets a date with a tap, like the day of a trip. Leave it empty to start with no date.</div>
                    </div>
                  </div>
                )}

                {r.kind === "choice" && (
                  <div className="store-options" role="group" aria-label={`${label} options`}>
                    <div className="field-head">
                      <span className="store-cell-label">Options</span>
                      <span className="muted small">{r.options.length} / {STORE_LIMITS.maxOptions}</span>
                    </div>
                    {r.options.map((o, oi) => {
                      const olabel = `${label} option ${oi + 1}`;
                      const owhat = o.label.trim() ? ` ${o.label.trim()}` : "";
                      return (
                        <div key={o.rid} className="store-option">
                          <input
                            className="input" value={o.label} placeholder="Name, like Good" aria-label={`${olabel} name`} data-rid={o.rid} data-part="name"
                            aria-invalid={error && /option/i.test(error) ? true : undefined} aria-describedby={errorId}
                            onChange={(e) => setItems(setStoreOption(draft.items, r.rid, o.rid, { label: e.target.value }))}
                          />
                          <select
                            className="input" value={o.icon} aria-label={`${olabel} icon`}
                            onChange={(e) => setItems(setStoreOption(draft.items, r.rid, o.rid, { icon: e.target.value }))}
                          >
                            <option value="">No icon</option>
                            {ICONS.map((icon) => <option key={icon.name} value={icon.name}>{icon.name}</option>)}
                          </select>
                          <div className="tracker-color">
                            <LiteralPicker
                              value={o.color === "" ? undefined : (o.color as ColorLiteral)} placeholder="No color" label={`${olabel} color`}
                              onChange={(color) => setItems(setStoreOption(draft.items, r.rid, o.rid, { color }))}
                            />
                            {o.color !== "" && (
                              <button
                                type="button" className="icon-btn" title="Remove the color" aria-label={`Remove ${olabel}${owhat} color`}
                                onClick={() => setItems(setStoreOption(draft.items, r.rid, o.rid, { color: "" }))}
                              ><X size={13} /></button>
                            )}
                          </div>
                          <button
                            type="button" className="icon-btn" title="Remove option" aria-label={`Remove ${lower} option ${oi + 1}${owhat}`}
                            onClick={() => {
                              focusAfter.current = byRid(r.rid, "name");
                              setItems(removeStoreOption(draft.items, r.rid, o.rid));
                            }}
                          ><Trash2 size={14} /></button>
                        </div>
                      );
                    })}
                    <button
                      type="button" className="link-btn" disabled={r.options.length >= STORE_LIMITS.maxOptions} aria-label={`Add an option to ${lower}${what}`}
                      onClick={() => {
                        const next = addStoreOption(draft.items, r.rid);
                        const options = next.find((x) => x.rid === r.rid)?.options ?? [];
                        const added = options[options.length - 1];
                        if (added && options.length > r.options.length) focusAfter.current = byRid(added.rid, "name");
                        setItems(next);
                      }}
                    ><Plus size={13} /> Add an option</button>
                    {r.options.length >= STORE_LIMITS.maxOptions && <span className="help"> A choice can have up to {STORE_LIMITS.maxOptions} options.</span>}
                  </div>
                )}

                {error && <div id={errorId} className="help help-error tracker-error" role="alert">{error}</div>}
              </div>
            );
          })}
        </div>
        <div>
          <button type="button" className="link-btn kv-add" disabled={full} onClick={add}>
            <Plus size={13} /> Add item
          </button>
          {full && <span className="help"> Built-in values can have up to {STORE_LIMITS.items} items.</span>}
        </div>
      </div>
    </div>
  );
}
