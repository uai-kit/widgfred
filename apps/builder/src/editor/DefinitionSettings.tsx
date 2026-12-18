// "Data & settings" tab: name, description, data sources and refresh policy.
import { isHttpSource, type DataSourceRef, type RefreshPolicy, type RegisteredSourceRef, type WidgetDefinition } from "@widgfred/schema";
import { Database, Plus, Trash2, X } from "lucide-react";
import type { SecretInfo, SourceInfo } from "../api.ts";
import { addHttpSource } from "../lib/httpSource.ts";
import { NumInput, Select } from "./controls.tsx";
import { HttpSourceCard } from "./HttpSourceCard.tsx";

const WEB_API = "__web_api__";

interface Props {
  def: WidgetDefinition;
  sources: SourceInfo[] | undefined;
  sourcesError?: Error;
  /** Server secrets a web API source may use (names and hosts only). */
  secrets?: SecretInfo[];
  secretsError?: Error;
  onChange: (next: WidgetDefinition) => void;
}

function suggestId(ref: string, taken: Set<string>): string {
  const base = ref.replace(/^ds_/, "").split("_")[0]!.replace(/[^a-zA-Z0-9_]/g, "") || "data";
  let id = /^[a-zA-Z_]/.test(base) ? base : `d${base}`;
  for (let n = 2; taken.has(id); n++) id = `${base}${n}`;
  return id;
}

/** "5" → 5, "true" → true, anything else (including bindings) stays text. */
export function coerceParam(raw: string): string | number | boolean {
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (raw.trim() !== "" && /^-?\d+(\.\d+)?$/.test(raw.trim())) return Number(raw);
  return raw;
}

export function DefinitionSettings({ def, sources, sourcesError, secrets, secretsError, onChange }: Props) {
  const set = (patch: Partial<WidgetDefinition>) => onChange({ ...def, ...patch });
  const replaceSource = (i: number, next: DataSourceRef) =>
    set({ dataSources: def.dataSources.map((d, j) => (j === i ? next : d)) });
  const removeSource = (i: number) => set({ dataSources: def.dataSources.filter((_, j) => j !== i) });
  const setSource = (i: number, patch: Partial<RegisteredSourceRef>) => {
    const cur = def.dataSources[i];
    if (cur && !isHttpSource(cur)) replaceSource(i, { ...cur, ...patch });
  };
  const setRefresh = (patch: Partial<RefreshPolicy>) => set({ refresh: { ...def.refresh, ...patch } });

  const addSource = (ref: string) => {
    if (ref === WEB_API) return set({ dataSources: addHttpSource(def.dataSources) });
    const info = sources?.find((s) => s.ref === ref);
    if (!info) return;
    const id = suggestId(ref, new Set(def.dataSources.map((d) => d.id)));
    set({ dataSources: [...def.dataSources, { id, ref, params: {} }] });
  };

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

      <section className="section-flat">
        <h3>Data</h3>
        <p className="help">
          A data source is a named set of live numbers and texts. Once added, use it in any text with <code>{"{{ name.field }}"}</code>, or press
          the <strong>bind</strong> button on a field.
        </p>
        {def.dataSources.map((ds, i) => {
          if (isHttpSource(ds)) {
            return (
              <HttpSourceCard
                key={i} ds={ds} secrets={secrets} secretsError={secretsError}
                onChange={(next) => replaceSource(i, next)} onRemove={() => removeSource(i)}
                pushMode={def.refresh.mode === "push"} fallbackMinutes={def.refresh.fallbackIntervalMinutes}
                onSwitchToInterval={() => setRefresh({ mode: "interval" })}
              />
            );
          }
          const info = sources?.find((s) => s.ref === ds.ref);
          const params = Object.entries(ds.params ?? {});
          return (
            <div key={i} className="card-mini">
              <div className="card-mini-head">
                <Database size={14} />
                <strong>{info?.title ?? ds.ref}</strong>
                <button className="icon-btn icon-danger" aria-label="Remove data source" title="Remove" onClick={() => removeSource(i)}><Trash2 size={14} /></button>
              </div>
              {info && <div className="help">{info.description}</div>}
              <div className="field">
                <div className="field-head"><label>Name used in bindings</label></div>
                <input className="input mono" value={ds.id} onChange={(e) => setSource(i, { id: e.target.value })} spellCheck={false} />
                {!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(ds.id) && <div className="help help-error">Letters, digits and _ only; must not start with a digit.</div>}
              </div>
              <div className="field">
                <div className="field-head"><label>Source</label></div>
                <select className="input" value={ds.ref} onChange={(e) => setSource(i, { ref: e.target.value })}>
                  {!info && <option value={ds.ref}>{ds.ref}</option>}
                  {(sources ?? []).map((s) => <option key={s.ref} value={s.ref}>{s.title}</option>)}
                </select>
              </div>
              <div className="field">
                <div className="field-head"><label>Parameters</label></div>
                {params.map(([k, v], pi) => (
                  <div key={pi} className="param-row">
                    <input className="input mono" value={k} placeholder="name" spellCheck={false} onChange={(e) => {
                      const next = params.map(([kk, vv], j) => [j === pi ? e.target.value : kk, vv] as const);
                      setSource(i, { params: Object.fromEntries(next) });
                    }} />
                    <input className="input mono" value={String(v)} placeholder="value or {{ binding }}" spellCheck={false} onChange={(e) =>
                      setSource(i, { params: { ...ds.params, [k]: coerceParam(e.target.value) } })} />
                    <button className="icon-btn" aria-label="Remove parameter" onClick={() => {
                      const { [k]: _gone, ...rest } = ds.params ?? {};
                      setSource(i, { params: rest });
                    }}><X size={14} /></button>
                  </div>
                ))}
                <button className="link-btn" onClick={() => setSource(i, { params: { ...ds.params, [`param${params.length + 1}`]: "" } })}>+ Add parameter</button>
              </div>
            </div>
          );
        })}
        {sourcesError && <div className="help help-error">Could not load data sources: {sourcesError.message}</div>}
        <div className="add-source">
          <Plus size={14} />
          <select className="input" value="" onChange={(e) => e.target.value && addSource(e.target.value)}>
            <option value="">Add a data source…</option>
            <option value={WEB_API}>Web API (any URL)…</option>
            <optgroup label={sources ? "Ready-made sources" : "Loading sources…"}>
              {(sources ?? []).map((s) => <option key={s.ref} value={s.ref}>{s.title}</option>)}
            </optgroup>
          </select>
        </div>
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
    </div>
  );
}
