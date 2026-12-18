// The "Screens" section next to the size tabs: list, add, rename and delete the full screens a widget can open.
import type { WidgetDefinition } from "@widgfred/schema";
import { Ellipsis, Plus, Smartphone } from "lucide-react";
import { useState } from "react";
import { checkScreenId, openersOf, screenIds, suggestScreenId } from "../lib/screens.ts";
import { Popover } from "./controls.tsx";

interface Props {
  def: WidgetDefinition;
  /** The screen being edited, if any. */
  screen: string | null;
  onSelect: (id: string) => void;
  onAdd: (id: string) => void;
  onRename: (from: string, to: string) => void;
  onDelete: (id: string) => void;
}

export function deleteWarning(def: WidgetDefinition, id: string): string {
  const n = openersOf(def, id).length;
  return n > 0
    ? `${n} layer${n === 1 ? "" : "s"} open the screen “${id}”. Delete it anyway? Those taps will do nothing until you pick another screen.`
    : `Delete the screen “${id}”?`;
}

export function ScreenTabs({ def, screen, onSelect, onAdd, onRename, onDelete }: Props) {
  const ids = screenIds(def);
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
                  onDelete={() => { if (confirm(deleteWarning(def, id))) { onDelete(id); close(); } }}
                />
              )}
            </Popover>
          )}
        </div>
      ))}
      <Popover
        trigger={(_, t) => <button className="family-add" onClick={t}><Plus size={13} /> Add screen</button>}
      >
        {(close) => <AddScreen def={def} onAdd={(id) => { onAdd(id); close(); }} />}
      </Popover>
    </div>
  );
}

function AddScreen({ def, onAdd }: { def: WidgetDefinition; onAdd: (id: string) => void }) {
  const [id, setId] = useState(() => suggestScreenId(def, screenIds(def).length === 0 ? "article" : "screen"));
  const problem = checkScreenId(def, id.trim());
  return (
    <form className="add-family" onSubmit={(e) => { e.preventDefault(); if (!problem) onAdd(id.trim()); }}>
      <div className="field">
        <div className="field-head"><label>Screen name</label></div>
        <input className="input" autoFocus value={id} spellCheck={false} aria-label="Screen name" onChange={(e) => setId(e.target.value)} />
        {problem ? <div className="help help-error">{problem}</div> : <div className="help">Layers pick it by this name in “On tap”.</div>}
      </div>
      <button type="submit" className="btn btn-primary btn-small" disabled={!!problem}>Add screen</button>
    </form>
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
