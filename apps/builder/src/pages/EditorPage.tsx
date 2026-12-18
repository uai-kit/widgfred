import { DEFAULT_DEVICE_ID, type Family, type NodeType, type ValidationIssue, type WidgetDefinition } from "@widgfred/schema";
import { ArrowLeft, Check, CircleAlert, Cloud, History, Loader2, Rocket } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, type DefinitionVersion, type SourceInfo } from "../api.ts";
import { ColorField, Popover, Toggle } from "../editor/controls.tsx";
import { DefinitionSettings } from "../editor/DefinitionSettings.tsx";
import { LayerTree } from "../editor/LayerTree.tsx";
import { defaultNode, FAMILY_NAMES } from "../editor/nodeSpec.ts";
import { PreviewPane, type PreviewPrefs } from "../editor/PreviewPane.tsx";
import { PropertyPanel } from "../editor/PropertyPanel.tsx";
import { usePreview } from "../editor/usePreview.ts";
import { addFamily, breadcrumb, definedFamilies, familyOfPath, nearestNodePath, nodeAt, removeFamily, rootPathFor } from "../lib/definition.ts";
import { timeAgo } from "../lib/format.ts";
import { flattenScope } from "../lib/scope.ts";
import { duplicateNode, insertNear, moveNode, parsePointer, removeNode, setAt, toPointer, type Path } from "../lib/tree.ts";
import { ErrorBanner, IssueList, Spinner } from "../ui/Common.tsx";
import { errorMessage } from "../ui/hooks.ts";
import { Modal } from "../ui/Modal.tsx";
import { useToast } from "../ui/Toast.tsx";
import { usePref } from "../ui/usePref.ts";

// Monaco is large: only load it when the JSON tab is opened.
const JsonView = lazy(() => import("../editor/JsonView.tsx"));

type SaveState = { state: "saved" | "dirty" | "saving" | "error"; message?: string };
type RightTab = "design" | "settings" | "json";

const DEFAULT_PREFS: PreviewPrefs = {
  deviceId: DEFAULT_DEVICE_ID, appearance: "light", data: "sample", zoom: 1, view: "selected", debug: false,
};

export function EditorPage({ id, onBack }: { id: string; onBack: () => void }) {
  const toast = useToast();
  const [def, setDef] = useState<WidgetDefinition | null>(null);
  const [loadError, setLoadError] = useState<Error>();
  const [publishedVersion, setPublishedVersion] = useState<number | null>(null);
  const [versions, setVersions] = useState<DefinitionVersion[]>([]);
  const [sources, setSources] = useState<SourceInfo[]>();
  const [sourcesError, setSourcesError] = useState<Error>();
  const [family, setFamily] = useState<Family>("systemSmall");
  const [selected, setSelected] = useState<string>("");
  const [rightTab, setRightTab] = useState<RightTab>("design");
  const [prefs, setPrefs] = usePref<PreviewPrefs>("widgfred.preview", DEFAULT_PREFS);
  const [save, setSave] = useState<SaveState>({ state: "saved" });
  const [publishing, setPublishing] = useState(false);
  const [publishIssues, setPublishIssues] = useState<ValidationIssue[] | null>(null);

  // ---------------------------------------------------------------------------------------- loading
  const loadDefinition = useCallback(async () => {
    try {
      const d = await api.getDefinition(id);
      setDef(d.draft);
      setPublishedVersion(d.publishedVersion);
      const first = definedFamilies(d.draft)[0] ?? "systemSmall";
      setFamily((f) => (d.draft.families[f] ? f : first));
      setSelected((s) => s || toPointer(rootPathFor(first)));
      setLoadError(undefined);
    } catch (e) {
      setLoadError(e as Error);
    }
  }, [id]);

  const loadVersions = useCallback(() => {
    api.versions(id).then(setVersions).catch(() => setVersions([]));
  }, [id]);

  useEffect(() => {
    void loadDefinition();
    loadVersions();
    api.sources().then(setSources).catch((e: Error) => setSourcesError(e));
  }, [loadDefinition, loadVersions]);

  // ------------------------------------------------------------------------------------- autosave
  const defRef = useRef(def);
  defRef.current = def;
  const dirtySeq = useRef(0);
  const savedSeq = useRef(0);
  const chain = useRef<Promise<boolean>>(Promise.resolve(true));

  const flush = useCallback((): Promise<boolean> => {
    chain.current = chain.current.then(async () => {
      const current = defRef.current;
      if (!current || savedSeq.current === dirtySeq.current) return true;
      const seq = dirtySeq.current;
      setSave({ state: "saving" });
      try {
        await api.saveDefinition(id, current);
        savedSeq.current = seq;
        setSave({ state: dirtySeq.current === seq ? "saved" : "dirty" });
        return true;
      } catch (e) {
        setSave({ state: "error", message: errorMessage(e) });
        return false;
      }
    });
    return chain.current;
  }, [id]);

  useEffect(() => {
    if (save.state !== "dirty") return;
    const t = setTimeout(() => void flush(), 1000);
    return () => clearTimeout(t);
  }, [def, save.state, flush]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (savedSeq.current !== dirtySeq.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      void flush(); // leaving the editor: write what is pending
    };
  }, [flush]);

  const update = useCallback((fn: (d: WidgetDefinition) => WidgetDefinition) => {
    setDef((prev) => (prev ? fn(prev) : prev));
    dirtySeq.current++;
    setSave({ state: "dirty" });
  }, []);

  // ----------------------------------------------------------------------- derived selection state
  const defined = useMemo(() => (def ? definedFamilies(def) : []), [def]);
  const activeFamily: Family = def?.families[family] ? family : defined[0] ?? "systemSmall";
  const rootPath = rootPathFor(activeFamily);
  const selectedPath: Path = useMemo(() => {
    const p = parsePointer(selected);
    return def && nodeAt(def, p) && familyOfPath(p) === activeFamily ? p : rootPath;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def, selected, activeFamily]);
  const selectedPointer = toPointer(selectedPath);
  const selectedNode = def ? nodeAt(def, selectedPath) : undefined;

  const select = useCallback(
    (path: Path) => {
      const f = familyOfPath(path);
      if (f) setFamily(f);
      setSelected(toPointer(path));
    },
    [],
  );
  const selectPointer = useCallback(
    (pointer: string) => {
      if (!def) return;
      const p = nearestNodePath(def, pointer);
      if (p) select(p);
    },
    [def, select],
  );

  // --------------------------------------------------------------------------------------- preview
  const preview = usePreview(def, prefs.data);
  const scopeFields = useMemo(() => flattenScope(preview.scope), [preview.scope]);

  // ------------------------------------------------------------------------------------ operations
  const setProp = (key: string, value: unknown) => update((d) => setAt(d, [...selectedPath, key], value));
  const setFamilyProp = (key: "background" | "fullBleed", value: unknown) =>
    update((d) => setAt(d, ["families", activeFamily, key], value));

  const add = (type: NodeType) => {
    if (!def) return;
    const r = insertNear(def, selectedPath, defaultNode(type));
    if (!r) return toast.push("info", "Select a Column, Row or Layers layer first, then add into it.");
    update(() => r.root);
    select(r.path);
  };
  const remove = () => {
    if (!def) return;
    const r = removeNode(def, selectedPath);
    update(() => r.root);
    select(r.path);
  };
  const move = (delta: -1 | 1) => {
    if (!def) return;
    const r = moveNode(def, selectedPath, delta);
    update(() => r.root);
    select(r.path);
  };
  const duplicate = () => {
    if (!def) return;
    const r = duplicateNode(def, selectedPath);
    update(() => r.root);
    select(r.path);
  };

  const applyJson = (next: WidgetDefinition) => {
    update(() => next);
    if (!next.families[family]) {
      const first = definedFamilies(next)[0];
      if (first) select(rootPathFor(first));
    }
  };

  // --------------------------------------------------------------------------------------- publish
  const publish = async () => {
    setPublishing(true);
    try {
      if (!(await flush())) {
        toast.push("error", "Could not save the draft, so nothing was published.");
        return;
      }
      const r = await api.publish(id);
      setPublishedVersion(r.version);
      loadVersions();
      const warn = r.issues.filter((i) => i.level === "warning").length;
      toast.push("success", `Published version ${r.version}${warn ? ` (${warn} warning${warn === 1 ? "" : "s"})` : ""}. Paired devices will update shortly.`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 422) setPublishIssues(e.issues ?? [{ level: "error", path: "", message: e.message }]);
      else toast.push("error", errorMessage(e));
    } finally {
      setPublishing(false);
    }
  };

  const rollback = async (version: number) => {
    if (!confirm(`Republish the content of version ${version} as a new version? Your current draft will be replaced.`)) return;
    try {
      if (!(await flush())) return toast.push("error", "Could not save the draft first.");
      const r = await api.rollback(id, version);
      setPublishedVersion(r.version);
      loadVersions();
      await loadDefinition();
      toast.push("success", `Version ${version} is live again as version ${r.version}.`);
    } catch (e) {
      toast.push("error", errorMessage(e));
    }
  };

  // ----------------------------------------------------------------------------------------- render
  if (loadError) {
    return (
      <div className="page">
        <button className="link-btn" onClick={onBack}><ArrowLeft size={14} /> Widgets</button>
        <ErrorBanner error={loadError} onRetry={loadDefinition} />
      </div>
    );
  }
  if (!def) return <div className="page"><Spinner label="Loading widget…" /></div>;

  const latest = versions[0]?.version ?? publishedVersion;

  return (
    <div className="editor">
      <header className="editor-head">
        <button className="btn btn-ghost" onClick={onBack}><ArrowLeft size={15} /> Widgets</button>
        <input
          className="title-input" value={def.name} maxLength={80} aria-label="Widget name" placeholder="Widget name"
          onChange={(e) => update((d) => ({ ...d, name: e.target.value }))}
        />
        <SaveIndicator state={save} />
        <div className="spacer" />
        <span className={`chip ${publishedVersion ? "chip-ok" : "chip-muted"}`}>{publishedVersion ? `Published v${publishedVersion}` : "Draft · not published"}</span>
        <Popover
          align="right"
          trigger={(_, t) => <button className="btn" onClick={t} disabled={versions.length === 0} title="Version history"><History size={15} /> Versions</button>}
        >
          {(close) => (
            <div className="versions">
              <div className="palette-title">Published versions</div>
              {versions.map((v) => (
                <div key={v.version} className="version-row">
                  <div>
                    <strong>v{v.version}</strong> {v.version === latest && <span className="chip chip-ok">live</span>}
                    <div className="muted small">{timeAgo(v.publishedAt)}</div>
                  </div>
                  {v.version !== latest && <button className="btn btn-small" onClick={() => { close(); void rollback(v.version); }}>Roll back</button>}
                </div>
              ))}
              {versions.length === 0 && <div className="muted small">Nothing published yet.</div>}
            </div>
          )}
        </Popover>
        <button className="btn btn-primary" onClick={publish} disabled={publishing}>
          {publishing ? <Loader2 size={15} className="spin" /> : <Rocket size={15} />} Publish
        </button>
      </header>

      <div className="editor-body">
        <aside className="col col-left">
          <div className="col-title">Layers <span className="muted small">{FAMILY_NAMES[activeFamily]}</span></div>
          <LayerTree
            definition={def}
            rootPath={rootPath}
            selected={selectedPath}
            onSelect={select}
            onAdd={add}
            onDelete={remove}
            onMove={move}
            onDuplicate={duplicate}
          />
        </aside>

        <main className="col col-center">
          <PreviewPane
            def={def}
            family={activeFamily}
            prefs={prefs}
            onPrefs={setPrefs}
            snapshots={preview.snapshots}
            issues={preview.issues}
            loading={preview.loading}
            error={preview.error}
            selectedPointer={selectedPointer}
            onSelectFamily={(f) => select(rootPathFor(f))}
            onAddFamily={(f, from) => {
              update((d) => addFamily(d, f, from));
              select(rootPathFor(f));
            }}
            onRemoveFamily={(f) => {
              update((d) => removeFamily(d, f));
              const next = defined.find((x) => x !== f);
              if (next) select(rootPathFor(next));
            }}
            onSelectPath={selectPointer}
            onSelectIssue={(issue) => {
              if (issue.family && def.families[issue.family] && !familyOfPath(parsePointer(issue.path))) select(rootPathFor(issue.family));
              selectPointer(issue.path);
              setRightTab("design");
            }}
            onReload={preview.reload}
          />
        </main>

        <aside className="col col-right">
          <div className="right-tabs">
            <div className="seg seg-wide">
              <button className={rightTab === "design" ? "is-on" : ""} onClick={() => setRightTab("design")}>Properties</button>
              <button className={rightTab === "settings" ? "is-on" : ""} onClick={() => setRightTab("settings")}>Data &amp; settings</button>
              <button className={rightTab === "json" ? "is-on" : ""} onClick={() => setRightTab("json")}>JSON</button>
            </div>
          </div>
          <div className={`right-body${rightTab === "json" ? " right-body-json" : ""}`}>
            {rightTab === "design" && (
              <>
                <div className="crumbs">
                  {breadcrumb(def, selectedPath).map((c, i, all) => (
                    <span key={i} className={i === all.length - 1 ? "is-last" : ""}>{c}</span>
                  ))}
                </div>
                <details className="section family-section" open={selectedPath.length === 3}>
                  <summary>Widget ({FAMILY_NAMES[activeFamily]})</summary>
                  <div className="section-body">
                    <div className="field">
                      <div className="field-head"><label>Background</label></div>
                      <ColorField value={def.families[activeFamily]?.background} onChange={(v) => setFamilyProp("background", v)} fallback="white" />
                      <div className="help">Default: white in light mode, near-black in dark mode.</div>
                    </div>
                    <div className="field field-inline">
                      <div className="field-head">
                        <label>Edge to edge</label>
                        <Toggle checked={def.families[activeFamily]?.fullBleed === true} onChange={(v) => setFamilyProp("fullBleed", v ? true : undefined)} label="Edge to edge" />
                      </div>
                      <div className="help">Removes the 16 pt margin around the content.</div>
                    </div>
                  </div>
                </details>
                {selectedNode ? (
                  <PropertyPanel key={selectedPointer} node={selectedNode} path={selectedPath} scope={scopeFields} onSet={setProp} />
                ) : (
                  <div className="muted pad">Select a layer to edit it.</div>
                )}
              </>
            )}
            {rightTab === "settings" && <DefinitionSettings def={def} sources={sources} sourcesError={sourcesError} onChange={(d) => update(() => d)} />}
            {rightTab === "json" && (
              <Suspense fallback={<div className="pad"><Spinner label="Loading editor…" /></div>}>
                <JsonView value={def} onApply={applyJson} />
              </Suspense>
            )}
          </div>
        </aside>
      </div>

      {publishIssues && (
        <Modal title="Can’t publish yet" onClose={() => setPublishIssues(null)}>
          <p>Fix these errors, then press Publish again. Click one to jump to the layer.</p>
          <IssueList
            issues={publishIssues}
            onSelect={(i) => {
              setPublishIssues(null);
              if (i.path) selectPointer(i.path);
              setRightTab("design");
            }}
          />
        </Modal>
      )}
    </div>
  );
}

function SaveIndicator({ state }: { state: SaveState }) {
  switch (state.state) {
    case "saving":
      return <span className="save save-busy"><Loader2 size={13} className="spin" /> Saving…</span>;
    case "dirty":
      return <span className="save save-dirty"><Cloud size={13} /> Unsaved changes</span>;
    case "error":
      return <span className="save save-error" title={state.message}><CircleAlert size={13} /> Not saved: {state.message}</span>;
    default:
      return <span className="save save-ok"><Check size={13} /> Saved</span>;
  }
}
