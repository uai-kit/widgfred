// "App" section of the definition settings: the icon, color and main screen of the mini app, with a small preview tile.
import type { WidgetDefinition } from "@widgfred/schema";
import { X } from "lucide-react";
import { appTile, mainScreenChoices, mainScreenValue, setApp, APP_NO_HOME } from "../lib/app.ts";
import { ICON_COMPONENTS } from "../preview/index.ts";
import { IconPicker, LiteralPicker } from "./controls.tsx";

/** The app icon: the icon on its color (the first letter of the name when there is no icon). */
export function AppTile({ def }: { def: Pick<WidgetDefinition, "app" | "name"> }) {
  const { icon, letter, background } = appTile(def);
  const Icon = icon ? ICON_COMPONENTS[icon] : undefined;
  return (
    <span className="app-tile" style={{ background }} role="img" aria-label="App icon preview">
      {Icon ? <Icon size={26} /> : <span aria-hidden="true">{letter}</span>}
    </span>
  );
}

export function AppSection({ def, onChange }: { def: WidgetDefinition; onChange: (next: WidgetDefinition) => void }) {
  const choices = mainScreenChoices(def);
  const hasScreens = choices.length > 1;
  return (
    <section className="section-flat" aria-labelledby="app-section-title">
      <h3 id="app-section-title">App</h3>
      <p className="help">How the app looks in Widgfred and on the Home Screen</p>
      <div className="app-section">
        <AppTile def={def} />
        <div className="app-fields">
          <div className="field">
            <div className="field-head">
              <span className="label" id="app-icon-label">Icon</span>
              {def.app?.icon !== undefined && (
                <button type="button" className="icon-btn" title="Remove the icon" aria-label="Remove the icon" onClick={() => onChange(setApp(def, { icon: undefined }))}>
                  <X size={13} />
                </button>
              )}
            </div>
            <div role="group" aria-labelledby="app-icon-label">
              <IconPicker value={def.app?.icon} onChange={(icon) => onChange(setApp(def, { icon }))} />
            </div>
          </div>
          <div className="field">
            <div className="field-head">
              <span className="label" id="app-color-label">Color</span>
              {def.app?.color !== undefined && (
                <button type="button" className="icon-btn" title="Remove the color" aria-label="Remove the color" onClick={() => onChange(setApp(def, { color: undefined }))}>
                  <X size={13} />
                </button>
              )}
            </div>
            <div role="group" aria-labelledby="app-color-label">
              <LiteralPicker value={def.app?.color} placeholder="accent" label="App color" onChange={(color) => onChange(setApp(def, { color }))} />
            </div>
          </div>
          <div className="field">
            <div className="field-head"><label htmlFor="app-home">Main screen</label></div>
            <select
              id="app-home" className="input" value={mainScreenValue(def)}
              onChange={(e) => onChange(setApp(def, { home: e.target.value === APP_NO_HOME ? undefined : e.target.value }))}
            >
              {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
            <div className="help">
              {hasScreens ? "The screen the app opens on." : "Add a screen to choose which one the app opens on."}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
