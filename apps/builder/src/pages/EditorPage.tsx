import { DEFAULT_DEVICE_ID, isAccessoryFamily, type AuthoredNode, type Family, type NodeType, type OpenAction, type ValidationIssue, type WidgetDefinition } from "@widgfred/schema";
import { ArrowLeft, Check, CircleAlert, Cloud, History, Loader2, Rocket } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, type DefinitionVersion, type ScreenParams, type SecretInfo, type SourceInfo } from "../api.ts";
import { ColorField, Popover, Toggle } from "../editor/controls.tsx";
import { DefinitionSettings } from "../editor/DefinitionSettings.tsx";
import { LayerTree } from "../editor/LayerTree.tsx";
import { ListModal } from "../editor/ListModal.tsx";
import { defaultNode, FAMILY_NAMES } from "../editor/nodeSpec.ts";
import { PreviewPane, type PreviewPrefs } from "../editor/PreviewPane.tsx";
import { PropertyPanel, PropField } from "../editor/PropertyPanel.tsx";
import { usePreview } from "../editor/usePreview.ts";
import {
  addFamily, breadcrumb, definedFamilies, familyOfPath, nearestNodePath, nodeAt, removeFamily, rootPathFor, screenOfPath, screenRootPath,
} from "../lib/definition.ts";
import { addScreen, deleteScreen, renameScreen, screenIds, type ScreenStarter } from "../lib/screens.ts";
import { timeAgo } from "../lib/format.ts";
import { listAnchor } from "../lib/listNode.ts";
import { flattenScope, scopeForNode } from "../lib/scope.ts";
import { duplicateNode, insertNear, moveNode, parsePointer, removeNode, setAt, toPointer, type Path } from "../lib/tree.ts";
import { ErrorBanner, IssueList, Spinner } from "../ui/Common.tsx";
import { errorMessage } from "../ui/hooks.ts";
import { CancelButton, Modal, useConfirm } from "../ui/Modal.tsx";
import { useToast } from "../ui/Toast.tsx";
import { usePref } from "../ui/usePref.ts";

// Monaco is large: only load it when the JSON tab is opened.
const JsonView = lazy(() => import("../editor/JsonView.tsx"));

type SaveState = { state: "saved" | "dirty" | "saving" | "error"; message?: string };
type RightTab = "design" | "settings" | "json";

const DEFAULT_PREFS: PreviewPrefs = {
  deviceId: DEFAULT_DEVICE_ID, appearance: "light", data: "sample", zoom: 1, view: "selected", debug: false, mode: "select",
};

type Nav = { screen: string; params: Record<string, string | number | boolean> };

export function EditorPage({ id, onBack }: { id: string; onBack: () => void }) {
  const toast = useToast();
  const { ask, dialog: confirmDialog } = useConfirm();
  const [def, setDef] = useState<WidgetDefinition | null>(null);
  const [loadError, setLoadError] = useState<Error>();
  const [publishedVersion, setPublishedVersion] = useState<number | null>(null);
  const [versions, setVersions] = useState<DefinitionVersion[]>([]);
  const [sources, setSources] = useState<SourceInfo[]>();
  const [sourcesError, setSourcesError] = useState<Error>();
  const [secrets, setSecrets] = useState<SecretInfo[]>();
  const [secretsError, setSecretsError] = useState<Error>();
  const [family, setFamily] = useState<Family>("systemSmall");
  const [selected, setSelected] = useState<string>("");
  /** The screen being edited; null while a widget size is. */
  const [screenId, setScreenId] = useState<string | null>(null);
  /** Params each screen is previewed with (set by tapping in Interact mode). */
  const [screenParams, setScreenParams] = useState<ScreenParams>({});
  /** Screens we navigated through by tapping, for the back button. */
  const [nav, setNav] = useState<Nav[]>([]);
  const [returnFamily, setReturnFamily] = useState<Family | null>(null);
  const [rightTab, setRightTab] = useState<RightTab>("design");
  const [prefs, setPrefs] = usePref<PreviewPrefs>("widgfred.preview", DEFAULT_PREFS);
  const [save, setSave] = useState<SaveState>({ state: "saved" });
  const [publishing, setPublishing] = useState(false);
  const [publishIssues, setPublishIssues] = useState<ValidationIssue[] | null>(null);
  /** The "Add a list" window: where the list goes, and the list to start with (from "Show as list"). */
  const [listModal, setListModal] = useState<{ anchor: Path; items?: string; uid: number }>();
  const listUid = useRef(0);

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
    api.secrets().then(setSecrets).catch((e: Error) => setSecretsError(e));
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
  const activeScreen = screenId && def?.screens?.[screenId] ? screenId : null;
  const screenLayout = activeScreen ? def?.screens?.[activeScreen] : undefined;
  const rootPath = activeScreen ? screenRootPath(activeScreen) : rootPathFor(activeFamily);
  const selectedPath: Path = useMemo(() => {
    const p = parsePointer(selected);
    const inContext = activeScreen ? screenOfPath(p) === activeScreen : familyOfPath(p) === activeFamily;
    return def && nodeAt(def, p) && inContext ? p : rootPath;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def, selected, activeFamily, activeScreen]);
  const selectedPointer = toPointer(selectedPath);
  const selectedNode = def ? nodeAt(def, selectedPath) : undefined;

  const select = useCallback(
    (path: Path) => {
      const s = screenOfPath(path);
      if (s) setScreenId(s);
      else {
        setScreenId(null);
        const f = familyOfPath(path);
        if (f) setFamily(f);
      }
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
  const preview = usePreview(def, prefs.data, screenParams);
  const scopeFields = useMemo(() => flattenScope(preview.scope), [preview.scope]);
  // What the bind picker offers for the selected node: repeat item fields and screen params come first.
  const nodeScope = useMemo(
    () => (def ? scopeForNode(def, selectedPath, preview.scope, scopeFields) : scopeFields),
    [def, selectedPath, preview.scope, scopeFields],
  );
  const screenScope = useMemo(
    () => (def && activeScreen ? scopeForNode(def, screenRootPath(activeScreen), preview.scope, scopeFields) : scopeFields),
    [def, activeScreen, preview.scope, scopeFields],
  );

  // ------------------------------------------------------------------------------------ operations
  const setProp = (key: string, value: unknown) => update((d) => setAt(d, [...selectedPath, key], value));
  const setFamilyProp = (key: "background" | "fullBleed", value: unknown) =>
    update((d) => setAt(d, ["families", activeFamily, key], value));

  const setScreenProp = (key: "title" | "background", value: unknown) => {
    if (activeScreen) update((d) => setAt(d, ["screens", activeScreen, key], value));
  };

  // ------------------------------------------------------------------------------------- screens
  const selectScreen = (id: string) => {
    setNav([]);
    select(screenRootPath(id));
  };
  const selectFamily = (f: Family) => {
    setNav([]);
    select(rootPathFor(f));
  };
  const addScreenOp = (id: string, starter?: ScreenStarter) => {
    update((d) => addScreen(d, id, starter));
    selectScreen(id);
  };
  const renameScreenOp = (from: string, to: string) => {
    update((d) => renameScreen(d, from, to));
    setScreenParams(({ [from]: moved, ...rest }) => (moved ? { ...rest, [to]: moved } : rest));
    selectScreen(to);
  };
  const deleteScreenOp = (id: string) => {
    update((d) => deleteScreen(d, id));
    setScreenParams(({ [id]: _gone, ...rest }) => rest);
    selectFamily(defined[0] ?? "systemSmall");
  };
  /** A node with `open` was tapped in Interact mode: show that screen with the tapped params. */
  const openScreen = (open: OpenAction) => {
    if (!def?.screens?.[open.screen]) {
      toast.push("info", `There is no screen called “${open.screen}”. Pick one in the layer's “On tap” section.`);
      return;
    }
    if (activeScreen) {
      const params = preview.screens?.[activeScreen]?.params ?? screenParams[activeScreen] ?? {};
      setNav((n) => [...n, { screen: activeScreen, params }]);
    } else {
      setNav([]);
      setReturnFamily(activeFamily);
    }
    setScreenParams((p) => ({ ...p, [open.screen]: open.params ?? {} }));
    select(screenRootPath(open.screen));
  };
  const goBack = () => {
    const last = nav[nav.length - 1];
    if (!last) return;
    setNav((n) => n.slice(0, -1));
    setScreenParams((p) => ({ ...p, [last.screen]: last.params }));
    select(screenRootPath(last.screen));
  };
  const closeScreen = () => {
    const back = returnFamily && def?.families[returnFamily] ? returnFamily : defined[0] ?? "systemSmall";
    selectFamily(back);
  };

  const add = (type: NodeType) => {
    if (!def) return;
    const r = insertNear(def, selectedPath, defaultNode(type));
    if (!r) return toast.push("info", "Select a Column, Row or Layers layer first, then add into it.");
    update(() => r.root);
    select(r.path);
  };
  // ---------------------------------------------------------------------------------------- lists
  const openList = (anchor: Path, items?: string) => setListModal({ anchor, items, uid: ++listUid.current });
  /** "Show as list" in a data tree: into the selected container, else the root of what is being edited. */
  const showListFrom = (items: string) => {
    if (!def) return;
    const anchor = listAnchor(def, selectedPath, rootPath);
    if (!anchor) {
      toast.push("info", "There is nowhere to put a list here. Select a Column, Row or Layers layer first, then press Add → List.");
      return;
    }
    openList(anchor, items);
  };
  const addList = (node: AuthoredNode) => {
    if (!def || !listModal) return;
    const r = insertNear(def, listModal.anchor, node);
    if (!r) {
      toast.push("info", "Select a Column, Row or Layers layer first, then add the list into it.");
      return;
    }
    update(() => r.root);
    select(r.path);
    setRightTab("design");
    setListModal(undefined);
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
    const ok = await ask({
      title: `Roll back to version ${version}?`,
      message: `The content of version ${version} is published again as a new version. Your current draft will be replaced.`,
      confirmLabel: `Roll back to v${version}`, destructive: true,
    });
    if (!ok) return;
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
          <div className="col-title">Layers <span className="muted small">{activeScreen ? `Screen · ${activeScreen}` : FAMILY_NAMES[activeFamily]}</span></div>
          <LayerTree
            definition={def}
            rootPath={rootPath}
            selected={selectedPath}
            onSelect={select}
            onAdd={add}
            onAddList={() => openList(selectedPath)}
            onDelete={remove}
            onMove={move}
            onDuplicate={duplicate}
            inScreen={!!activeScreen}
            family={activeScreen ? undefined : activeFamily}
          />
        </aside>

        <main className="col col-center">
          <PreviewPane
            def={def}
            family={activeFamily}
            prefs={prefs}
            onPrefs={setPrefs}
            snapshots={preview.snapshots}
            screens={preview.screens}
            screen={activeScreen}
            onSelectScreen={selectScreen}
            onAddScreen={addScreenOp}
            onRenameScreen={renameScreenOp}
            onDeleteScreen={deleteScreenOp}
            onOpen={openScreen}
            onBack={activeScreen && nav.length > 0 ? goBack : undefined}
            onClose={activeScreen ? closeScreen : undefined}
            issues={preview.issues}
            loading={preview.loading}
            error={preview.error}
            selectedPointer={selectedPointer}
            onSelectFamily={selectFamily}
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
              else if (issue.screen && def.screens?.[issue.screen] && !screenOfPath(parsePointer(issue.path))) select(screenRootPath(issue.screen));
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
                {activeScreen && screenLayout && (
                  <details className="section family-section" open={selectedPath.length === 3}>
                    <summary>Screen ({activeScreen})</summary>
                    <div className="section-body">
                      <PropField
                        spec={{ key: "title", label: "Title", kind: "text", placeholder: "Shown in the navigation bar", help: "Use {{ … }} to show live data, for example the story’s section." }}
                        value={screenLayout.title}
                        scope={screenScope}
                        onChange={(v) => setScreenProp("title", v)}
                      />
                      <div className="field">
                        <div className="field-head"><label>Background</label></div>
                        <ColorField value={screenLayout.background} onChange={(v) => setScreenProp("background", v)} fallback="white" />
                        <div className="help">Default: white in light mode, black in dark mode.</div>
                      </div>
                    </div>
                  </details>
                )}
                {/* Lock Screen sizes have no background or margin of their own: those fields are errors there. */}
                {!activeScreen && !isAccessoryFamily(activeFamily) && (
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
                )}
                {selectedNode ? (
                  <PropertyPanel key={selectedPointer} node={selectedNode} path={selectedPath} scope={nodeScope} def={def} screens={screenIds(def)} onSet={setProp} />
                ) : (
                  <div className="muted pad">Select a layer to edit it.</div>
                )}
              </>
            )}
            {rightTab === "settings" && <DefinitionSettings def={def} sources={sources} sourcesError={sourcesError} secrets={secrets} secretsError={secretsError} issues={preview.issues} onChange={(d) => update(() => d)} onShowList={showListFrom} />}
            {rightTab === "json" && (
              <Suspense fallback={<div className="pad"><Spinner label="Loading editor…" /></div>}>
                <JsonView value={def} onApply={applyJson} />
              </Suspense>
            )}
          </div>
        </aside>
      </div>

      {publishIssues && (
        <Modal title="Can’t publish yet" onClose={() => setPublishIssues(null)} footer={<CancelButton label="Close" />}>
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
      {listModal && (
        <ListModal
          key={listModal.uid} def={def} anchor={listModal.anchor} scope={preview.scope} baseFields={scopeFields} initialItems={listModal.items}
          onAdd={addList} onClose={() => setListModal(undefined)}
          onOpenData={() => { setListModal(undefined); setRightTab("settings"); }}
        />
      )}
      {confirmDialog}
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
