import type { Snapshot, WidgetDefinition } from "@widgfred/schema";
import { FAMILIES } from "@widgfred/schema";
import { FilePlus2, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type DefinitionSummary } from "../api.ts";
import { blankDefinition, FAMILY_NAMES } from "../editor/nodeSpec.ts";
import { timeAgo } from "../lib/format.ts";
import { WidgetPreview } from "../preview/index.ts";
import { EmptyState, ErrorBanner, Spinner } from "../ui/Common.tsx";
import { errorMessage, usePolling } from "../ui/hooks.ts";
import { Modal } from "../ui/Modal.tsx";
import { useToast } from "../ui/Toast.tsx";

export function WidgetsPage({ onOpen }: { onOpen: (id: string) => void }) {
  const toast = useToast();
  const list = usePolling(() => api.listDefinitions(), null);
  const [gallery, setGallery] = useState(false);

  const remove = async (d: DefinitionSummary) => {
    if (!confirm(`Delete “${d.name}”? This removes the draft${d.publishedVersion ? " and its published versions" : ""}.`)) return;
    try {
      await api.deleteDefinition(d.id);
      toast.push("success", `Deleted “${d.name}”.`);
      list.reload();
    } catch (e) {
      toast.push("error", errorMessage(e));
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Widgets</h1>
          <p className="muted">Each widget is a design plus the live data it shows. Start from a template, tweak it, publish it.</p>
        </div>
        <button className="btn btn-primary btn-large" onClick={() => setGallery(true)}><Plus size={16} /> New widget</button>
      </div>

      <ErrorBanner error={list.error} onRetry={list.reload} />
      {list.loading && !list.data && <Spinner label="Loading widgets…" />}

      {list.data && list.data.length === 0 && (
        <EmptyState
          title="No widgets yet"
          action={<button className="btn btn-primary" onClick={() => setGallery(true)}><FilePlus2 size={15} /> Create your first widget</button>}
        >
          Pick a template to see how a widget looks, or start from a blank one.
        </EmptyState>
      )}

      {list.data && list.data.length > 0 && (
        <div className="cards">
          {list.data.map((d) => (
            <div key={d.id} className="card widget-card" role="button" tabIndex={0} onClick={() => onOpen(d.id)} onKeyDown={(e) => e.key === "Enter" && onOpen(d.id)}>
              <div className="card-top">
                <h3>{d.name || "Untitled"}</h3>
                <button className="icon-btn icon-danger" title="Delete" aria-label={`Delete ${d.name}`} onClick={(e) => { e.stopPropagation(); void remove(d); }}><Trash2 size={15} /></button>
              </div>
              {d.description && <p className="muted clamp-2">{d.description}</p>}
              <div className="card-meta">
                <span className={`chip ${d.publishedVersion ? "chip-ok" : "chip-muted"}`}>{d.publishedVersion ? `Published v${d.publishedVersion}` : "Draft"}</span>
                {FAMILIES.filter((f) => d.families.includes(f)).map((f) => <span key={f} className="chip">{FAMILY_NAMES[f]}</span>)}
              </div>
              <div className="muted small">Edited {timeAgo(d.draftUpdatedAt)}</div>
            </div>
          ))}
        </div>
      )}

      {gallery && <TemplateGallery onClose={() => setGallery(false)} onCreated={onOpen} />}
    </div>
  );
}

function TemplateGallery({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const toast = useToast();
  const [templates, setTemplates] = useState<WidgetDefinition[]>();
  const [error, setError] = useState<Error>();
  const [creating, setCreating] = useState<string | null>(null);

  useEffect(() => {
    api.templates().then(setTemplates).catch((e: Error) => setError(e));
  }, []);

  const create = async (key: string, body: Parameters<typeof api.createDefinition>[0]) => {
    setCreating(key);
    try {
      const d = await api.createDefinition(body);
      onCreated(d.id);
    } catch (e) {
      toast.push("error", errorMessage(e));
      setCreating(null);
    }
  };

  return (
    <Modal title="New widget" onClose={onClose} wide>
      <p className="muted">Pick a starting point. Previews use sample data.</p>
      <ErrorBanner error={error} />
      {!templates && !error && <Spinner label="Loading templates…" />}
      <div className="gallery">
        <button className="template-card" disabled={!!creating} onClick={() => create("blank", blankDefinition())}>
          <div className="template-preview template-blank"><Plus size={28} /></div>
          <strong>Blank</strong>
          <span className="muted small">Start from scratch</span>
        </button>
        {templates?.map((t) => (
          <button key={t.id} className="template-card" disabled={!!creating} onClick={() => create(t.id, { templateId: t.id })}>
            <div className="template-preview"><TemplatePreview def={t} /></div>
            <strong>{t.name}</strong>
            <span className="muted small clamp-2">{t.description}</span>
          </button>
        ))}
      </div>
      {creating && <Spinner label="Creating…" />}
    </Modal>
  );
}

function TemplatePreview({ def }: { def: WidgetDefinition }) {
  const [snap, setSnap] = useState<Snapshot>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    api
      .preview(def, "sample")
      .then((r) => {
        if (!live) return;
        const s = r.snapshots.systemSmall ?? r.snapshots.systemMedium ?? r.snapshots.systemLarge;
        if (s) setSnap(s);
        else setFailed(true);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [def]);
  if (snap) return <WidgetPreview snapshot={snap} deviceId="iphone-6.1" appearance="light" zoom={snap.family === "systemSmall" ? 0.9 : 0.5} />;
  return failed ? <span className="muted small">No preview</span> : <Spinner />;
}
