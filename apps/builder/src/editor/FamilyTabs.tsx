import { familyFrame, familySize, FAMILIES, isAccessoryFamily, type Family, type WidgetDefinition } from "@widgfred/schema";
import { Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { definedFamilies } from "../lib/definition.ts";
import { CancelButton, Modal, useConfirm } from "../ui/Modal.tsx";
import { FAMILY_GROUPS, FAMILY_NAMES, LOCK_SCREEN_HELP } from "./nodeSpec.ts";

interface Props {
  def: WidgetDefinition;
  /** null while a screen is being edited */
  family: Family | null;
  onSelect: (f: Family) => void;
  onAdd: (family: Family, copyFrom: Family) => void;
  onRemove: (family: Family) => void;
}

const SIZE_HINTS: Record<Family, string> = {
  systemSmall: "A square. One number or a short note.",
  systemMedium: "A wide rectangle. A few lines or a small chart.",
  systemLarge: "A tall rectangle. A list or a full chart.",
  accessoryCircular: "A small circle on the Lock Screen. A gauge or one number.",
  accessoryRectangular: "A small rectangle on the Lock Screen. A title and a value.",
  accessoryInline: "One line above the clock. An icon and a short text.",
};

/** Height reserved for every size thumbnail; each shape is scaled by the same factor to fit (contain) inside it. */
export const THUMB_BOX = 84;

/** Scale that fits the largest family inside the thumbnail box, shared so the shapes stay proportional to each other. */
export function thumbScale(families: readonly Family[] = FAMILIES): number {
  return THUMB_BOX / Math.max(...families.map((f) => Math.max(familySize(f).width, familySize(f).height)));
}

/** The outline of a size thumbnail: the Lock Screen sizes are a circle, a rounded rectangle or a plain strip. */
function thumbRadius(f: Family, scale: number): string | number | undefined {
  if (!isAccessoryFamily(f)) return undefined;
  const frame = familyFrame(f);
  return frame.shape === "circle" ? "50%" : frame.shape === "roundedRectangle" ? Math.max(2, Math.round(frame.cornerRadius * scale)) : 2;
}

export function FamilyTabs({ def, family, onSelect, onAdd, onRemove }: Props) {
  const defined = definedFamilies(def);
  const missing = FAMILIES.filter((f) => !defined.includes(f));
  const groups = FAMILY_GROUPS.map((g) => ({ ...g, families: g.families.filter((f) => defined.includes(f)) })).filter((g) => g.families.length > 0);
  const grouped = groups.length > 1;
  const [adding, setAdding] = useState(false);
  const { ask, dialog } = useConfirm();
  // The remove button goes away with the size: focus lands on the tab that is selected afterwards, else on the tab list.
  const tabs = useRef<HTMLDivElement>(null);
  const afterRemove = () => tabs.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? tabs.current;
  return (
    <div className="family-tabs" role="tablist" ref={tabs} tabIndex={-1}>
      {groups.map((g) => {
        const tabs = g.families.map((f) => (
          <div key={f} className={`family-tab${f === family ? " is-on" : ""}`}>
            <button role="tab" aria-selected={f === family} onClick={() => onSelect(f)}>{FAMILY_NAMES[f]}</button>
            {defined.length > 1 && f === family && (
              <button
                className="tab-x" title={`Remove the ${FAMILY_NAMES[f]} size`} aria-label={`Remove ${FAMILY_NAMES[f]}`}
                onClick={() => void ask({
                  title: `Remove the ${FAMILY_NAMES[f]} size?`,
                  message: `The ${FAMILY_NAMES[f]} layout is deleted from this widget. The other sizes stay as they are.`,
                  confirmLabel: `Remove ${FAMILY_NAMES[f]}`, destructive: true, returnFocus: afterRemove,
                }).then((ok) => ok && onRemove(f))}
              ><X size={12} /></button>
            )}
          </div>
        ));
        // The group names only show once there are two groups to tell apart.
        return grouped ? (
          <div key={g.name} className="tab-group" role="group" aria-label={g.name}>
            <span className="tab-group-label" aria-hidden="true">{g.name}</span>
            {tabs}
          </div>
        ) : tabs;
      })}
      {missing.length > 0 && <button className="family-add" onClick={() => setAdding(true)}><Plus size={13} /> Add size</button>}
      {adding && (
        <AddSizeModal
          defined={defined} missing={missing} current={family}
          onAdd={(target, from) => { onAdd(target, from); setAdding(false); }} onClose={() => setAdding(false)}
        />
      )}
      {dialog}
    </div>
  );
}

function AddSizeModal({ defined, missing, current, onAdd, onClose }: {
  defined: Family[]; missing: Family[]; current: Family | null; onAdd: (target: Family, from: Family) => void; onClose: () => void;
}) {
  // A copy is taken from a Home Screen size (any size when there is none): Lock Screen sizes are too different to copy.
  const sources = defined.filter((f) => !isAccessoryFamily(f)).length > 0 ? defined.filter((f) => !isAccessoryFamily(f)) : defined;
  const firstSource: Family = current && sources.includes(current) ? current : sources[0] ?? "systemSmall";
  const [target, setTarget] = useState<Family>(missing[0]!);
  const [from, setFrom] = useState<Family>(firstSource);
  const lockTarget = isAccessoryFamily(target);
  return (
    <Modal
      title="Add a size" description="Widgets can have a different design for each size on the Home Screen and the Lock Screen." size="default"
      dirty={target !== missing[0] || from !== firstSource} onClose={onClose}
      footer={
        <>
          <CancelButton />
          <button type="submit" form="add-size-form" className="btn btn-primary">Add {FAMILY_NAMES[target]}</button>
        </>
      }
    >
      <form id="add-size-form" className="modal-form" onSubmit={(e) => { e.preventDefault(); onAdd(target, from); }}>
        <fieldset className="choice-group">
          <legend>Size</legend>
          {FAMILY_GROUPS.map((g) => {
            const scale = thumbScale(g.families);
            return (
              <div key={g.name} className="size-group">
                <div className="size-group-title">{g.name}</div>
                <div className="choice-grid choice-grid-3">
                  {g.families.map((f) => {
                    const exists = defined.includes(f);
                    const { width, height } = familySize(f);
                    return (
                      <label key={f} className={`choice-card size-card${target === f && !exists ? " is-on" : ""}${exists ? " is-disabled" : ""}`}>
                        <input type="radio" name="size" className="sr-only" disabled={exists} checked={target === f && !exists} onChange={() => setTarget(f)} />
                        <span className="size-stage" aria-hidden="true">
                          <span className="size-shape" style={{ width: Math.round(width * scale), height: Math.round(height * scale), borderRadius: thumbRadius(f, scale) }} />
                        </span>
                        <strong>{FAMILY_NAMES[f]}</strong>
                        <span className="muted small">{width} × {height} pt</span>
                        <span className="muted small">{exists ? "Already added" : SIZE_HINTS[f]}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
          <div className="help">Sizes shown for an iPhone 15 / 16. Other phones are a few points larger or smaller.</div>
        </fieldset>
        {lockTarget ? (
          <div className="help">The new size starts from a ready-made layout, so you only adjust it. {LOCK_SCREEN_HELP}</div>
        ) : (
          <div className="field">
            <div className="field-head"><label htmlFor="size-from">Start from a copy of</label></div>
            <select id="size-from" className="input" value={from} onChange={(e) => setFrom(e.target.value as Family)}>
              {sources.map((f) => <option key={f} value={f}>{FAMILY_NAMES[f]}</option>)}
            </select>
            <div className="help">The new size starts as a copy of this design, so you only adjust it.</div>
          </div>
        )}
      </form>
    </Modal>
  );
}
