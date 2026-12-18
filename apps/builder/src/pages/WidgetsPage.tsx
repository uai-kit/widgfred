import type { Snapshot, WidgetDefinition } from "@widgfred/schema";
import { FAMILIES, isHttpSource } from "@widgfred/schema";
import { FilePlus2, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, type DefinitionSummary } from "../api.ts";
import { blankDefinition, FAMILY_NAMES } from "../editor/nodeSpec.ts";
import { timeAgo } from "../lib/format.ts";
import { WidgetPreview } from "../preview/index.ts";
import { EmptyState, ErrorBanner, Spinner } from "../ui/Common.tsx";
import { focusIndexAfterRemoval } from "../ui/focusReturn.ts";
import { errorMessage, usePolling } from "../ui/hooks.ts";
import { CancelButton, Modal, useConfirm } from "../ui/Modal.tsx";
import { useToast } from "../ui/Toast.tsx";

/** Templates that fetch from a web API are "Starter apps"; the rest (registered business data) are "Business". */
export function groupTemplates(templates: WidgetDefinition[]): { starter: WidgetDefinition[]; business: WidgetDefinition[] } {
  const starter = templates.filter((t) => t.dataSources.some(isHttpSource));
  return { starter, business: templates.filter((t) => !starter.includes(t)) };
}

export function WidgetsPage({ onOpen }: { onOpen: (id: string) => void }) {
  const toast = useToast();
  const list = usePolling(() => api.listDefinitions(), null);
  const [gallery, setGallery] = useState(false);
  const { ask, dialog } = useConfirm();
  // After a delete the card (and its Delete button) is gone: focus the card that took its place, else New widget.
  const cards = useRef<HTMLDivElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const focusAfterDelete = useRef<number>(undefined);
  useEffect(() => {
    const removed = focusAfterDelete.current;
    if (removed === undefined || !list.data) return;
    focusAfterDelete.current = undefined;
    const all = cards.current ? Array.from(cards.current.querySelectorAll<HTMLElement>(".widget-card")) : [];
    (all[focusIndexAfterRemoval(removed, all.length)] ?? newButton.current)?.focus({ preventScroll: true });
  }, [list.data]);

  const remove = async (d: DefinitionSummary) => {
    const ok = await ask({
      title: `Delete “${d.name || "Untitled"}”?`,
      message: `This removes the draft${d.publishedVersion ? " and its published versions" : ""}. This can’t be undone.`,
      confirmLabel: "Delete widget", destructive: true, returnFocus: newButton,
    });
    if (!ok) return;
    try {
      const index = list.data?.findIndex((x) => x.id === d.id) ?? -1;
      await api.deleteDefinition(d.id);
      toast.push("success", `Deleted “${d.name}”.`);
      if (index >= 0) focusAfterDelete.current = index;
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
        <button className="btn btn-primary btn-large" ref={newButton} onClick={() => setGallery(true)}><Plus size={16} /> New widget</button>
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
        <div className="cards" ref={cards}>
          {list.data.map((d) => (
            <div key={d.id} className="card widget-card" role="button" tabIndex={0} onClick={() => onOpen(d.id)} onKeyDown={(e) => e.target === e.currentTarget && e.key === "Enter" && onOpen(d.id)}>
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
      {dialog}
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

  const groups = templates ? groupTemplates(templates) : undefined;
  const grouped = !!groups && groups.starter.length > 0 && groups.business.length > 0;
  const card = (t: WidgetDefinition) => (
    <button key={t.id} className="template-card" disabled={!!creating} onClick={() => create(t.id, { templateId: t.id })}>
      <div className="template-preview"><TemplatePreview def={t} /></div>
      <strong>{t.name}</strong>
      <span className="muted small clamp-2">{t.description}</span>
    </button>
  );
  const blank = (
    <button key="blank" className="template-card" disabled={!!creating} onClick={() => create("blank", blankDefinition())}>
      <div className="template-preview template-blank"><Plus size={28} /></div>
      <strong>Blank</strong>
      <span className="muted small">Start from scratch</span>
    </button>
  );

  return (
    <Modal
      title="New widget" description="Pick a starting point. You can change everything afterwards. Previews use sample data."
      size="wide" onClose={onClose}
      footer={<>{creating && <Spinner label="Creating…" />}<CancelButton /></>}
    >
      <ErrorBanner error={error} />
      {!templates && !error && <Spinner label="Loading templates…" />}
      {grouped ? (
        <>
          <h3 className="group-title">Starter apps</h3>
          <p className="help">Use live data from the web.</p>
          <div className="gallery">{blank}{groups.starter.map(card)}</div>
          <h3 className="group-title">Business</h3>
          <p className="help">Use your company’s data.</p>
          <div className="gallery">{groups.business.map(card)}</div>
        </>
      ) : (
        <div className="gallery">{blank}{templates?.map(card)}</div>
      )}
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
