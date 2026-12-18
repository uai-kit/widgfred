// Center column: family tabs, preview controls, the canvas and the issues list.
import { familySize, REFERENCE_DEVICES, type Appearance, type Family, type Snapshot, type ValidationIssue, type WidgetDefinition } from "@widgfred/schema";
import { Moon, RefreshCw, Sun } from "lucide-react";
import { definedFamilies } from "../lib/definition.ts";
import { WidgetPreview } from "../preview/index.ts";
import { ErrorBanner, IssueList, Spinner } from "../ui/Common.tsx";
import { FamilyTabs } from "./FamilyTabs.tsx";
import { FAMILY_NAMES } from "./nodeSpec.ts";

export interface PreviewPrefs {
  deviceId: string;
  appearance: Appearance;
  data: "sample" | "live";
  zoom: 1 | 2;
  view: "selected" | "all";
  debug: boolean;
}

interface Props {
  def: WidgetDefinition;
  family: Family;
  prefs: PreviewPrefs;
  onPrefs: (patch: Partial<PreviewPrefs>) => void;
  snapshots?: Partial<Record<Family, Snapshot>>;
  issues: ValidationIssue[];
  loading: boolean;
  error?: Error;
  selectedPointer: string;
  onSelectFamily: (f: Family) => void;
  onAddFamily: (family: Family, copyFrom: Family) => void;
  onRemoveFamily: (family: Family) => void;
  /** A node path (pointer) chosen on the canvas. */
  onSelectPath: (pointer: string) => void;
  onSelectIssue: (issue: ValidationIssue) => void;
  onReload: () => void;
}

export function PreviewPane(p: Props) {
  const { prefs } = p;
  const defined = definedFamilies(p.def);
  const shown = prefs.view === "all" ? defined : [p.family];
  const errors = p.issues.filter((i) => i.level === "error").length;
  const warnings = p.issues.length - errors;

  return (
    <div className="center">
      <div className="center-bar">
        <FamilyTabs def={p.def} family={p.family} onSelect={p.onSelectFamily} onAdd={p.onAddFamily} onRemove={p.onRemoveFamily} />
        <div className="spacer" />
        {p.loading && <Spinner />}
        <button className="icon-btn" title="Refresh preview" aria-label="Refresh preview" onClick={p.onReload}><RefreshCw size={14} /></button>
      </div>

      <div className="controls">
        <label className="ctl">Device
          <select className="input input-small" value={prefs.deviceId} onChange={(e) => p.onPrefs({ deviceId: e.target.value })}>
            {REFERENCE_DEVICES.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <div className="seg" aria-label="Appearance">
          <button className={prefs.appearance === "light" ? "is-on" : ""} onClick={() => p.onPrefs({ appearance: "light" })}><Sun size={13} /> Light</button>
          <button className={prefs.appearance === "dark" ? "is-on" : ""} onClick={() => p.onPrefs({ appearance: "dark" })}><Moon size={13} /> Dark</button>
        </div>
        <div className="seg" aria-label="Data">
          <button className={prefs.data === "sample" ? "is-on" : ""} onClick={() => p.onPrefs({ data: "sample" })}>Sample data</button>
          <button className={prefs.data === "live" ? "is-on" : ""} onClick={() => p.onPrefs({ data: "live" })}>Live data</button>
        </div>
        <div className="seg" aria-label="Zoom">
          <button className={prefs.zoom === 1 ? "is-on" : ""} onClick={() => p.onPrefs({ zoom: 1 })}>1×</button>
          <button className={prefs.zoom === 2 ? "is-on" : ""} onClick={() => p.onPrefs({ zoom: 2 })}>2×</button>
        </div>
        <div className="seg" aria-label="Sizes">
          <button className={prefs.view === "selected" ? "is-on" : ""} onClick={() => p.onPrefs({ view: "selected" })}>This size</button>
          <button className={prefs.view === "all" ? "is-on" : ""} onClick={() => p.onPrefs({ view: "all" })} disabled={defined.length < 2}>All sizes</button>
        </div>
        <label className="check" title="Outline nodes marked privacy-sensitive">
          <input type="checkbox" checked={prefs.debug} onChange={(e) => p.onPrefs({ debug: e.target.checked })} /> Show privacy
        </label>
      </div>

      <div className={`stage${prefs.appearance === "dark" ? " stage-dark" : ""}`}>
        <div className="stage-inner">
          {shown.map((f) => {
            const snap = p.snapshots?.[f];
            const size = familySize(f, prefs.deviceId);
            return (
              <figure key={f} className="stage-item">
                {prefs.view === "all" && <figcaption>{FAMILY_NAMES[f]} <span>{size.width}×{size.height} pt</span></figcaption>}
                {snap ? (
                  <WidgetPreview
                    snapshot={snap}
                    deviceId={prefs.deviceId}
                    appearance={prefs.appearance}
                    zoom={prefs.zoom}
                    debug={prefs.debug}
                    selectedPath={f === p.family ? p.selectedPointer : undefined}
                    onSelect={(path) => p.onSelectPath(path)}
                  />
                ) : (
                  <div className="widget-skeleton" style={{ width: size.width * prefs.zoom, height: size.height * prefs.zoom }}>
                    {p.loading ? <Spinner /> : <span className="muted small">No preview</span>}
                  </div>
                )}
                {prefs.view === "selected" && <figcaption>{FAMILY_NAMES[f]} <span>{size.width}×{size.height} pt</span></figcaption>}
              </figure>
            );
          })}
        </div>
      </div>
      <div className="disclaimer">Approximation — the device is the source of truth.</div>

      <div className="issues-panel">
        <div className="issues-head">
          <strong>Checks</strong>
          {p.issues.length === 0 ? (
            <span className="chip chip-ok">All good</span>
          ) : (
            <>
              {errors > 0 && <span className="chip chip-error">{errors} error{errors === 1 ? "" : "s"}</span>}
              {warnings > 0 && <span className="chip chip-warning">{warnings} warning{warnings === 1 ? "" : "s"}</span>}
              <span className="muted small">Click one to jump to the layer.</span>
            </>
          )}
        </div>
        {p.error && !(p.issues.length > 0) && <ErrorBanner error={p.error} onRetry={p.onReload} />}
        {p.error && p.issues.length > 0 && <div className="muted small pad-x">Showing the last good preview. {p.error.message}</div>}
        <IssueList issues={p.issues} onSelect={p.onSelectIssue} />
      </div>
    </div>
  );
}
