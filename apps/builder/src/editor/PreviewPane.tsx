// Center column: family tabs, preview controls, the canvas and the issues list.
import {
  familySize, isAccessoryFamily, REFERENCE_DEVICES, type Appearance, type Family, type OpenAction, type ScreenSnapshot, type Snapshot, type ValidationIssue, type WidgetDefinition,
} from "@widgfred/schema";
import { MousePointer, MousePointerClick, Moon, RefreshCw, Sun } from "lucide-react";
import { definedFamilies } from "../lib/definition.ts";
import { screenIds, type ScreenStarter } from "../lib/screens.ts";
import { ScreenPreview, screenSizeOf, WidgetPreview } from "../preview/index.ts";
import { ErrorBanner, IssueList, Spinner } from "../ui/Common.tsx";
import { FamilyTabs } from "./FamilyTabs.tsx";
import { FAMILY_NAMES, LOCK_SCREEN_HELP } from "./nodeSpec.ts";
import { ScreenTabs } from "./ScreenTabs.tsx";

export const SMALL_WIDGET_NOTE = "Small widgets open one screen for the whole widget";

export interface PreviewPrefs {
  deviceId: string;
  appearance: Appearance;
  data: "sample" | "live";
  zoom: 1 | 2;
  view: "selected" | "all";
  debug: boolean;
  /** "select" (default): clicking selects a layer. "interact": clicking a node with `open` opens its screen. */
  mode?: "select" | "interact";
}

interface Props {
  def: WidgetDefinition;
  family: Family;
  prefs: PreviewPrefs;
  onPrefs: (patch: Partial<PreviewPrefs>) => void;
  snapshots?: Partial<Record<Family, Snapshot>>;
  /** Resolved screens (preview.screens). */
  screens?: Record<string, ScreenSnapshot>;
  /** The screen being edited; null/undefined while editing a widget size. */
  screen?: string | null;
  onSelectScreen?: (id: string) => void;
  onAddScreen?: (id: string, starter?: ScreenStarter) => void;
  onRenameScreen?: (from: string, to: string) => void;
  onDeleteScreen?: (id: string) => void;
  /** A node with `open` was clicked in Interact mode. */
  onOpen?: (open: OpenAction) => void;
  /** Set when the screen was reached by tapping (shows a back button). */
  onBack?: () => void;
  onClose?: () => void;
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
  const screen = p.screen ?? null;
  const interact = prefs.mode === "interact";
  const hasScreens = screenIds(p.def).length > 0;
  const screenSnap = screen ? p.screens?.[screen] : undefined;
  const screenSize = screenSizeOf(prefs.deviceId);

  return (
    <div className="center">
      <div className="center-bar">
        <FamilyTabs def={p.def} family={screen ? null : p.family} onSelect={p.onSelectFamily} onAdd={p.onAddFamily} onRemove={p.onRemoveFamily} />
        <ScreenTabs
          def={p.def}
          screen={screen}
          onSelect={(id) => p.onSelectScreen?.(id)}
          onAdd={(id, starter) => p.onAddScreen?.(id, starter)}
          onRename={(a, b) => p.onRenameScreen?.(a, b)}
          onDelete={(id) => p.onDeleteScreen?.(id)}
        />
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
        {!screen && (
          <div className="seg" aria-label="Sizes">
            <button className={prefs.view === "selected" ? "is-on" : ""} onClick={() => p.onPrefs({ view: "selected" })}>This size</button>
            <button className={prefs.view === "all" ? "is-on" : ""} onClick={() => p.onPrefs({ view: "all" })} disabled={defined.length < 2}>All sizes</button>
          </div>
        )}
        {(hasScreens || screen) && (
          <div className="seg" aria-label="Click mode">
            <button className={!interact ? "is-on" : ""} onClick={() => p.onPrefs({ mode: "select" })} title="Click a layer to edit it"><MousePointer size={13} /> Select</button>
            <button className={interact ? "is-on" : ""} onClick={() => p.onPrefs({ mode: "interact" })} title="Click like on the phone: layers with an “On tap” open their screen"><MousePointerClick size={13} /> Interact</button>
          </div>
        )}
        <label className="check" title="Outline nodes marked privacy-sensitive">
          <input type="checkbox" checked={prefs.debug} onChange={(e) => p.onPrefs({ debug: e.target.checked })} /> Show privacy
        </label>
      </div>

      <div className={`stage${prefs.appearance === "dark" ? " stage-dark" : ""}`}>
        <div className="stage-inner">
          {screen && (
            <figure className="stage-item">
              {screenSnap ? (
                <ScreenPreview
                  snapshot={screenSnap}
                  deviceId={prefs.deviceId}
                  appearance={prefs.appearance}
                  debug={prefs.debug}
                  selectedPath={p.selectedPointer}
                  interact={interact}
                  onSelect={(path) => p.onSelectPath(path)}
                  onOpen={p.onOpen}
                  onBack={p.onBack}
                  onClose={p.onClose}
                />
              ) : (
                <div className="widget-skeleton" style={{ width: screenSize.width * 0.5, height: screenSize.height * 0.5 }}>
                  {p.loading ? <Spinner /> : <span className="muted small">No preview for this screen yet</span>}
                </div>
              )}
              <figcaption>Screen · {screen} <span>{screenSize.width}×{screenSize.height} pt</span></figcaption>
              {interact && <div className="stage-note">Interact mode: click a layer that opens a screen, like on the phone.</div>}
            </figure>
          )}
          {!screen && shown.map((f) => {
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
                    interact={interact}
                    onOpen={p.onOpen}
                  />
                ) : (
                  <div className="widget-skeleton" style={{ width: size.width * prefs.zoom, height: size.height * prefs.zoom }}>
                    {p.loading ? <Spinner /> : <span className="muted small">No preview</span>}
                  </div>
                )}
                {prefs.view === "selected" && <figcaption>{FAMILY_NAMES[f]} <span>{size.width}×{size.height} pt</span></figcaption>}
                {f === "systemSmall" && hasScreens && <div className="stage-note">{SMALL_WIDGET_NOTE}</div>}
              </figure>
            );
          })}
        </div>
      </div>
      {!screen && shown.some(isAccessoryFamily) && <div className="help lock-help" role="note">{LOCK_SCREEN_HELP}</div>}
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
