// "Data & settings" tab: name, description, a compact list of data sources (add/edit happen in a modal) and refresh policy.
import { isHttpSource, isStoreSource, isTrackerSource, MAX_DATA_SOURCES, type RefreshPolicy, type ValidationIssue, type WidgetDefinition } from "@widgfred/schema";
import { ChevronRight, Database, Globe, Hash, ListChecks, Plus } from "lucide-react";
import { useRef, useState } from "react";
import type { SecretInfo, SourceInfo } from "../api.ts";
import { hasBackdropSize, setLockScreenBackground } from "../lib/definition.ts";
import { addSourceBlockedReason, issuesForSource, problemSummary, sourceHost } from "../lib/sourceDraft.ts";
import { focusIndexAfterRemoval } from "../ui/focusReturn.ts";
import { AppSection } from "./AppSection.tsx";
import { NumInput, Select, Toggle } from "./controls.tsx";
import { LOCK_SCREEN_HELP } from "./nodeSpec.ts";
import { SourceModal, type SourceModalMode } from "./SourceModal.tsx";

export { coerceParam } from "../lib/sourceDraft.ts";

/** "Built-in list · 6 items" */
const trackerSummary = (count: number) => `Built-in list · ${count === 0 ? "no items" : count === 1 ? "1 item" : `${count} items`}`;

/** "Built-in values · 3 items" */
const storeSummary = (count: number) => `Built-in values · ${count === 0 ? "no items" : count === 1 ? "1 item" : `${count} items`}`;

interface Props {
  def: WidgetDefinition;
  sources: SourceInfo[] | undefined;
  sourcesError?: Error;
  /** Server secrets a web API source may use (names and hosts only). */
  secrets?: SecretInfo[];
  secretsError?: Error;
  /** Issues of the last preview; a source with problems gets a chip. */
  issues?: ValidationIssue[];
  onChange: (next: WidgetDefinition) => void;
  /** Show a list from a source's result in the layout (the source window closes first). */
  onShowList?: (path: string) => void;
}

export function DefinitionSettings({ def, sources, sourcesError, secrets, secretsError, issues, onChange, onShowList }: Props) {
  const set = (patch: Partial<WidgetDefinition>) => onChange({ ...def, ...patch });
  const setRefresh = (patch: Partial<RefreshPolicy>) => set({ refresh: { ...def.refresh, ...patch } });
  // `uid` makes every opening a fresh modal, so state (draft, test results) never carries over to another source.
  const [modal, setModal] = useState<{ mode: SourceModalMode; uid: number }>();
  const uid = useRef(0);
  const open = (mode: SourceModalMode) => setModal({ mode, uid: ++uid.current });
  // When the source that was opened is deleted, focus goes to the row that took its place, else to the Add button.
  const list = useRef<HTMLUListElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const returnFocusTo = (index: number | null) => () => {
    const rows = list.current ? Array.from(list.current.querySelectorAll<HTMLElement>(".ds-row")) : [];
    return (index === null ? undefined : rows[focusIndexAfterRemoval(index, rows.length)]) ?? addRef.current;
  };

  const blocked = addSourceBlockedReason(def.dataSources.length);
  const empty = def.dataSources.length === 0;
  const hasWebApi = def.dataSources.some(isHttpSource);

  const addButton = (
    <button
      type="button" ref={addRef} className={`btn btn-block${empty ? " btn-primary" : ""}`} disabled={!!blocked}
      aria-describedby={blocked ? "ds-limit" : undefined} title={blocked ?? undefined} onClick={() => open({ type: "add" })}
    >
      <Plus size={15} /> Add data source
    </button>
  );

  return (
    <div className="props settings">
      <section className="section-flat">
        <h3>About this widget</h3>
        <div className="field">
          <div className="field-head"><label>Name</label></div>
          <input className="input" value={def.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} />
        </div>
        <div className="field">
          <div className="field-head"><label>Description</label></div>
          <textarea
            className="input textarea" rows={2} maxLength={300} value={def.description ?? ""}
            onChange={(e) => set({ description: e.target.value === "" ? undefined : e.target.value })}
          />
          <div className="help">Shown to people when they pick this widget on their phone.</div>
        </div>
      </section>

      <AppSection def={def} onChange={onChange} />

      {hasBackdropSize(def) && (
        <section className="section-flat">
          <h3>Lock Screen</h3>
          <div className="field field-inline">
            <div className="field-head">
              <label>Soft backdrop</label>
              <Toggle checked={def.lockScreenBackground !== false} onChange={(on) => onChange(setLockScreenBackground(def, on))} label="Soft backdrop" />
            </div>
            <div className="help">A soft, see-through circle or rectangle behind the round and rectangle sizes. {LOCK_SCREEN_HELP}</div>
          </div>
        </section>
      )}

      <section className="section-flat">
        <h3 className="section-title">Data <span className="muted small">{def.dataSources.length} / {MAX_DATA_SOURCES}</span></h3>
        <p className="help">
          A data source is a named set of live numbers and texts. Once added, use it in any text with <code>{"{{ name.field }}"}</code>, or press
          the <strong>bind</strong> button on a field.
        </p>

        {empty ? (
          <div className="ds-empty">
            <Database size={22} />
            <strong>No data yet</strong>
            <p>Connect your widget to live information: a web address that returns data, or one of the ready-made sources.</p>
            {addButton}
          </div>
        ) : (
          <>
            <ul className="ds-list" ref={list}>
              {def.dataSources.map((ds, i) => {
                const http = isHttpSource(ds);
                const tracker = isTrackerSource(ds);
                const store = isStoreSource(ds);
                const info = isHttpSource(ds) || isTrackerSource(ds) || isStoreSource(ds) ? undefined : sources?.find((s) => s.ref === ds.ref);
                const secondary = isTrackerSource(ds) ? trackerSummary(ds.tracker.items.length)
                  : isStoreSource(ds) ? storeSummary(ds.store.items.length)
                  : isHttpSource(ds) ? sourceHost(ds) ?? "Web API"
                  : info?.title ?? (sources ? `${ds.ref} (not found)` : ds.ref);
                const problems = issuesForSource(issues, i);
                const hasError = problems.some((p) => p.level === "error");
                const summary = problemSummary(problems);
                return (
                  <li key={i}>
                    <button type="button" className="ds-row" onClick={() => open({ type: "edit", index: i })}>
                      <span className={`ds-icon${http ? "" : " ds-icon-alt"}`}>{http ? <Globe size={16} /> : tracker ? <ListChecks size={16} /> : store ? <Hash size={16} /> : <Database size={16} />}</span>
                      <span className="ds-main">
                        <span className="ds-name mono"><span className="sr-only">Edit data source </span>{ds.id}</span>
                        <span className="ds-sub">{secondary}</span>
                        {summary && (
                          <span className={`ds-problem ds-problem-${summary.level}`}>
                            <span className="sr-only">{summary.level === "error" ? "Error: " : "Warning: "}</span>
                            {summary.message}{summary.more > 0 && <span className="ds-more"> · +{summary.more} more</span>}
                          </span>
                        )}
                        {(http && ds.sample !== undefined || problems.length > 0) && (
                          <span className="ds-chips">
                            {http && ds.sample !== undefined && <span className="chip chip-ok" title="Previews with sample data use the saved response">sample saved</span>}
                            {problems.length > 0 && (
                              <span className={`chip ${hasError ? "chip-error" : "chip-warning"}`} title={problems[0]!.message}>
                                {hasError ? "has an error" : "needs attention"}
                              </span>
                            )}
                          </span>
                        )}
                      </span>
                      <ChevronRight size={15} className="ds-go" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
            {addButton}
          </>
        )}
        {blocked && <div id="ds-limit" className="help">{blocked}</div>}
        {sourcesError && <div className="help help-error">Could not load data sources: {sourcesError.message}</div>}
      </section>

      <section className="section-flat">
        <h3>Refresh</h3>
        <div className="field">
          <div className="field-head"><label>When should the widget update?</label></div>
          <Select
            value={def.refresh.mode}
            allowEmpty={false}
            options={["push", "interval", "both"]}
            onChange={(v) => setRefresh({ mode: (v ?? "push") as RefreshPolicy["mode"] })}
          />
          <div className="help">
            <strong>push</strong>: right when data changes · <strong>interval</strong>: on a timer · <strong>both</strong>: push, with a timer as safety net.
          </div>
        </div>
        {hasWebApi && def.refresh.mode === "push" && (
          <div className="banner banner-warn" role="status" data-hint="push-mode">
            <div>
              Web APIs don't signal changes; this widget updates every {def.refresh.fallbackIntervalMinutes} minutes.{" "}
              <button className="link-btn" onClick={() => setRefresh({ mode: "interval" })}>Switch to interval</button>
            </div>
          </div>
        )}
        <div className="grid-2">
          <div className="field">
            <div className="field-head"><label>Min. minutes between pushes</label></div>
            <NumInput value={def.refresh.minIntervalMinutes} min={1} onChange={(v) => typeof v === "number" && setRefresh({ minIntervalMinutes: Math.round(v) })} />
          </div>
          <div className="field">
            <div className="field-head"><label>Fallback every (minutes)</label></div>
            <NumInput value={def.refresh.fallbackIntervalMinutes} min={5} onChange={(v) => typeof v === "number" && setRefresh({ fallbackIntervalMinutes: Math.round(v) })} />
          </div>
        </div>
      </section>

      {modal && (
        <SourceModal
          key={modal.uid} mode={modal.mode} def={def} sources={sources} sourcesError={sourcesError}
          secrets={secrets} secretsError={secretsError} onChange={onChange} onClose={() => setModal(undefined)} onShowList={onShowList}
          issues={modal.mode.type === "edit" ? issuesForSource(issues, modal.mode.index) : undefined}
          returnFocus={returnFocusTo(modal.mode.type === "edit" ? modal.mode.index : null)}
        />
      )}
    </div>
  );
}
