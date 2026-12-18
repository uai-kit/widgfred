// The "Screens" section next to the size tabs: list, add (in a modal), rename and delete the full screens a widget can open.
import type { WidgetDefinition } from "@widgfred/schema";
import { Ellipsis, Plus, Smartphone } from "lucide-react";
import { useRef, useState } from "react";
import {
  checkScreenId, openersOf, SCREEN_STARTERS, screenIds, suggestScreenId, type ScreenStarter,
} from "../lib/screens.ts";
import { FootNote } from "../ui/Common.tsx";
import { CancelButton, Modal, useConfirm } from "../ui/Modal.tsx";
import { Popover } from "./controls.tsx";

interface Props {
  def: WidgetDefinition;
  /** The screen being edited, if any. */
  screen: string | null;
  onSelect: (id: string) => void;
  onAdd: (id: string, starter?: ScreenStarter) => void;
  onRename: (from: string, to: string) => void;
  onDelete: (id: string) => void;
}

/** What deleting a screen breaks, in plain words (the dialog's title already names the screen). */
export function deleteMessage(def: WidgetDefinition, id: string): string {
  const n = openersOf(def, id).length;
  return n > 0
    ? `${n} layer${n === 1 ? "" : "s"} open this screen. Those taps will do nothing until you pick another screen.`
    : "This can’t be undone.";
}

export function ScreenTabs({ def, screen, onSelect, onAdd, onRename, onDelete }: Props) {
  const ids = screenIds(def);
  const [adding, setAdding] = useState(false);
  const { ask, dialog } = useConfirm();
  const addButton = useRef<HTMLButtonElement>(null);
  return (
    <div className="family-tabs screen-tabs" role="tablist" aria-label="Screens">
      <span className="screen-label" title="Full screens a widget opens when tapped"><Smartphone size={13} /> Screens</span>
      {ids.map((id) => (
        <div key={id} className={`family-tab${id === screen ? " is-on" : ""}`}>
          <button role="tab" aria-selected={id === screen} onClick={() => onSelect(id)}>{id}</button>
          {id === screen && (
            <Popover
              trigger={(_, t) => <button className="tab-x" title="Rename or delete this screen" aria-label={`Options for ${id}`} onClick={t}><Ellipsis size={14} /></button>}
            >
              {(close) => (
                <ScreenOptions
                  def={def} id={id}
                  onRename={(to) => { onRename(id, to); close(); }}
                  onDelete={() => {
                    // The popover (and its Delete button) goes away with close(); a deleted screen takes its options
                    // button with it, so focus goes to Add screen afterwards.
                    const answer = ask({
                      title: `Delete the screen “${id}”?`, message: deleteMessage(def, id), confirmLabel: "Delete screen", destructive: true,
                      returnFocus: addButton,
                    });
                    close();
                    void answer.then((ok) => ok && onDelete(id));
                  }}
                />
              )}
            </Popover>
          )}
        </div>
      ))}
      <button className="family-add" ref={addButton} onClick={() => setAdding(true)}><Plus size={13} /> Add screen</button>
      {adding && <AddScreenModal def={def} onAdd={(id, starter) => { onAdd(id, starter); setAdding(false); }} onClose={() => setAdding(false)} />}
      {dialog}
    </div>
  );
}

function AddScreenModal({ def, onAdd, onClose }: { def: WidgetDefinition; onAdd: (id: string, starter: ScreenStarter) => void; onClose: () => void }) {
  const [initialId] = useState(() => suggestScreenId(def, screenIds(def).length === 0 ? "article" : "screen"));
  const [id, setId] = useState(initialId);
  const [starter, setStarter] = useState<ScreenStarter>("blank");
  const name = id.trim();
  const problem = checkScreenId(def, name);
  const submit = () => { if (!problem) onAdd(name, starter); };
  return (
    <Modal
      title="Add a screen" description="A screen is a full page that opens when someone taps your widget."
      dirty={id !== initialId || starter !== "blank"} onClose={onClose}
      footer={
        <>
          {problem && <FootNote id="screen-note">{problem}</FootNote>}
          <CancelButton />
          <button type="submit" form="add-screen-form" className="btn btn-primary" disabled={!!problem} aria-describedby={problem ? "screen-note" : undefined}>Add screen</button>
        </>
      }
    >
      <form id="add-screen-form" className="modal-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="field">
          <div className="field-head"><label htmlFor="screen-name">Screen name</label></div>
          <input
            id="screen-name" className={`input${problem ? " is-invalid" : ""}`} value={id} spellCheck={false}
            aria-invalid={problem ? true : undefined} aria-describedby="screen-name-help" onChange={(e) => setId(e.target.value)}
          />
          {problem
            ? <div id="screen-name-help" className="help help-error" role="alert">{problem}</div>
            : <div id="screen-name-help" className="help">Layers pick this screen by its name in “On tap”. Letters, numbers and underscores.</div>}
        </div>
        <fieldset className="choice-group">
          <legend>Start from</legend>
          <div className="choice-grid">
            {SCREEN_STARTERS.map((s) => (
              <label key={s.id} className={`choice-card${starter === s.id ? " is-on" : ""}`}>
                <input type="radio" name="starter" className="sr-only" checked={starter === s.id} onChange={() => setStarter(s.id)} />
                <strong>{s.title}</strong>
                <span className="muted small">{s.description}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}

function ScreenOptions({ def, id, onRename, onDelete }: { def: WidgetDefinition; id: string; onRename: (to: string) => void; onDelete: () => void }) {
  const [name, setName] = useState(id);
  const problem = checkScreenId(def, name.trim(), id);
  return (
    <div className="add-family">
      <form onSubmit={(e) => { e.preventDefault(); if (!problem && name.trim() !== id) onRename(name.trim()); }}>
        <div className="field">
          <div className="field-head"><label>Rename</label></div>
          <input className="input" value={name} spellCheck={false} aria-label="New screen name" onChange={(e) => setName(e.target.value)} />
          {problem ? <div className="help help-error">{problem}</div> : <div className="help">Layers that open it are updated too.</div>}
        </div>
        <button type="submit" className="btn btn-small" disabled={!!problem || name.trim() === id}>Rename</button>
      </form>
      <button type="button" className="btn btn-small btn-danger-ghost" onClick={onDelete}>Delete screen</button>
    </div>
  );
}
