// Add / edit a data source in a modal. Works on a LOCAL draft: the definition (and so autosave) is only touched by the
// primary button. Step 1 (adding) picks the kind of data; step 2 configures it.
import { Database, Globe, Hash, ListChecks, Trash2, ArrowLeft } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { ValidationIssue, WidgetDefinition } from "@widgfred/schema";
import type { SecretInfo, SourceInfo } from "../api.ts";
import {
  addSourceBlockedReason, applyDraft, backNeedsConfirm, checkDraft, draftFromSource, isDraftDirty, locateSource, newHttpDraft, newRegisteredDraft, newStoreDraft, newTrackerDraft,
  removeSourceAt, type SourceDraft,
} from "../lib/sourceDraft.ts";
import { FootNote, Spinner } from "../ui/Common.tsx";
import type { ReturnFocus } from "../ui/focusReturn.ts";
import { CancelButton, Modal, useConfirm } from "../ui/Modal.tsx";
import { RegisteredEditor } from "./RegisteredEditor.tsx";
import { StoreEditor } from "./StoreEditor.tsx";
import { TrackerEditor } from "./TrackerEditor.tsx";
import { WebApiEditor } from "./WebApiEditor.tsx";

export type SourceModalMode = { type: "add" } | { type: "edit"; index: number };

interface Props {
  mode: SourceModalMode;
  def: WidgetDefinition;
  sources: SourceInfo[] | undefined;
  sourcesError?: Error;
  secrets: SecretInfo[] | undefined;
  secretsError?: Error;
  onChange: (next: WidgetDefinition) => void;
  onClose: () => void;
  /** What the last preview found wrong with the source being edited. */
  issues?: ValidationIssue[];
  /** Where focus goes on close when the row that opened the modal is gone (the source was deleted). */
  returnFocus?: ReturnFocus;
  /** Show a list of this source in the layout. The modal closes first; only offered for a saved, unchanged source. */
  onShowList?: (path: string) => void;
}

/** Step 1 of adding: what kind of data? */
export function KindPicker({ sources, sourcesError, blockedReason, onPickWeb, onPickTracker, onPickStore, onPickRegistered }: {
  sources: SourceInfo[] | undefined;
  sourcesError?: Error;
  /** Why nothing can be added (the widget is at its limit); the choices are disabled and this is shown. */
  blockedReason?: string | null;
  onPickWeb: () => void;
  onPickTracker: () => void;
  onPickStore: () => void;
  onPickRegistered: (ref: string) => void;
}) {
  return (
    <div className="kind-picker">
      {blockedReason && <div className="banner banner-warn" role="status">{blockedReason}</div>}
      <div className="kind-grid">
        <button type="button" className="kind-card" disabled={!!blockedReason} onClick={onPickWeb}>
          <span className="kind-icon"><Globe size={18} /></span>
          <strong>Web API</strong>
          <span className="muted">Any web address that returns JSON, a common data format. For example weather, prices or a status page.</span>
        </button>
        <button type="button" className="kind-card" disabled={!!blockedReason} onClick={onPickTracker}>
          <span className="kind-icon kind-icon-list"><ListChecks size={18} /></span>
          <strong>Built-in list</strong>
          <span className="muted">A list you type here, like habits. People check items off each day on their phone.</span>
        </button>
        <button type="button" className="kind-card" disabled={!!blockedReason} onClick={onPickStore}>
          <span className="kind-icon kind-icon-values"><Hash size={18} /></span>
          <strong>Built-in values</strong>
          <span className="muted">Numbers, choices and dates you type here, like a counter, a mood or a countdown. People change them with a tap.</span>
        </button>
      </div>
      <h3 className="group-title">Ready-made sources</h3>
      {!sources && !sourcesError && <Spinner label="Loading ready-made sources…" />}
      {sourcesError && <div className="help help-error" role="alert">Couldn’t load the ready-made sources: {sourcesError.message}. You can still add a web API.</div>}
      {sources && sources.length === 0 && <div className="help">There are no ready-made sources on this server.</div>}
      {sources && sources.length > 0 && (
        <div className="kind-grid">
          {sources.map((s) => (
            <button key={s.ref} type="button" className="kind-card" disabled={!!blockedReason} onClick={() => onPickRegistered(s.ref)}>
              <span className="kind-icon kind-icon-alt"><Database size={18} /></span>
              <strong>{s.title}</strong>
              <span className="muted">{s.description}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function SourceModal({ mode, def, sources, sourcesError, secrets, secretsError, onChange, onClose, issues, returnFocus, onShowList }: Props) {
  const editIndex = mode.type === "edit" ? mode.index : null;
  const original = editIndex !== null ? def.dataSources[editIndex] : undefined;
  const taken = useMemo(
    () => new Set(def.dataSources.filter((_, i) => i !== editIndex).map((d) => d.id)),
    [def.dataSources, editIndex],
  );
  const [draft, setDraft] = useState<SourceDraft | null>(() => (original ? draftFromSource(original) : null));
  const initial = useRef<SourceDraft | null>(draft);
  const urlRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  // Pressing a blocked Save leads to the first problem instead of doing nothing.
  const [attempt, setAttempt] = useState(0);
  const { ask, dialog } = useConfirm();

  const start = (d: SourceDraft) => {
    initial.current = d;
    setDraft(d);
  };

  const info = draft?.kind === "registered" ? sources?.find((s) => s.ref === draft.ref) : undefined;
  const check = useMemo(() => (draft ? checkDraft(draft, taken) : undefined), [draft, taken]);
  const dirty = !!draft && !!initial.current && isDraftDirty(initial.current, draft);
  const adding = editIndex === null;
  const blockedByLimit = adding ? addSourceBlockedReason(def.dataSources.length) : null;
  const reason = blockedByLimit ?? check?.blocker ?? (!adding && !dirty ? "Nothing has changed yet." : null);

  const save = () => {
    if (!draft) return;
    if (reason) {
      setAttempt((n) => n + 1);
      return;
    }
    const at = original && editIndex !== null ? locateSource(def, editIndex, original.id) : null;
    onChange(applyDraft(def, draft, at));
    onClose();
  };

  // Back drops the draft, so a changed one is only dropped after the user agrees.
  const goBack = async () => {
    if (backNeedsConfirm(initial.current, draft)) {
      const ok = await ask({
        title: "Discard your changes?", message: "Going back to the choice of data discards what you entered for this source.",
        confirmLabel: "Discard changes", cancelLabel: "Keep editing", destructive: true,
      });
      if (!ok) return;
    }
    initial.current = null;
    setDraft(null);
  };

  const remove = async () => {
    if (!original || editIndex === null) return;
    const ok = await ask({
      title: `Delete “${original.id}”?`,
      message: <>Layers that use <code>{original.id}</code> will show nothing until you pick another data source. You can add it again later.</>,
      confirmLabel: "Delete data source", destructive: true,
    });
    if (!ok) return;
    const at = locateSource(def, editIndex, original.id);
    if (at >= 0) onChange(removeSourceAt(def, at));
    onClose();
  };

  // A list can only be shown once the source is saved as it appears here (the layout reads the saved source).
  const showList = onShowList && !adding && !dirty ? (path: string) => { onClose(); onShowList(path); } : undefined;
  const listHint = !onShowList ? undefined
    : adding ? "To show a list from this data, add the data source first, then open it again."
    : dirty ? "Save your changes to show a list from this data." : undefined;

  // One Modal instance for both steps, so focus returns to the button that opened it however far the user went.
  const step1 = !draft;
  const title = step1
    ? "What kind of data?"
    : adding
      ? draft.kind === "http" ? "Add a web API" : draft.kind === "tracker" ? "Add a built-in list" : draft.kind === "store" ? "Add built-in values" : `Add “${info?.title ?? draft.ref}”`
      : `Edit “${original?.id ?? draft.name}”`;
  const description = step1
    ? "Add a data source · step 1 of 2"
    : adding ? "Add a data source · step 2 of 2. Nothing is saved until you press Add data source." : "Changes apply when you press Save changes.";

  return (
    <>
      <Modal
        title={title} description={description} size={!draft ? "wide" : draft.kind === "http" ? "xl" : draft.kind === "tracker" || draft.kind === "store" ? "wide" : "default"}
        focusKey={draft ? `form-${draft.kind}` : "pick"}
        initialFocus={adding && draft?.kind === "http" ? urlRef : adding && (draft?.kind === "tracker" || draft?.kind === "store") ? nameRef : undefined}
        dirty={dirty} onClose={onClose} returnFocus={returnFocus}
        footerStart={!draft ? undefined : adding
          ? <button type="button" className="btn btn-ghost" onClick={() => void goBack()}><ArrowLeft size={15} /> Back</button>
          : <button type="button" className="btn btn-danger-ghost" onClick={() => void remove()}><Trash2 size={15} /> Delete</button>}
        footer={!draft ? <CancelButton /> : (
          <>
            {reason && <FootNote id="foot-note">{reason}</FootNote>}
            <CancelButton />
            <button type="button" className="btn btn-primary" aria-disabled={reason ? true : undefined} aria-describedby={reason ? "foot-note" : undefined} onClick={save}>
              {adding ? "Add data source" : "Save changes"}
            </button>
          </>
        )}
      >
        {!draft ? (
          <KindPicker
            sources={sources} sourcesError={sourcesError} blockedReason={blockedByLimit}
            onPickWeb={() => start(newHttpDraft(taken))}
            onPickTracker={() => start(newTrackerDraft(taken))}
            onPickStore={() => start(newStoreDraft(taken))}
            onPickRegistered={(ref) => start(newRegisteredDraft(ref, taken))}
          />
        ) : draft.kind === "http" ? (
          <WebApiEditor
            draft={draft} check={check!} taken={taken} originalName={original?.id} onChange={setDraft}
            secrets={secrets} secretsError={secretsError} urlRef={urlRef} issues={issues} attempt={attempt}
            onShowList={showList} listHint={listHint}
          />
        ) : draft.kind === "tracker" ? (
          <TrackerEditor draft={draft} check={check!} originalName={original?.id} onChange={setDraft} issues={issues} attempt={attempt} nameRef={nameRef} />
        ) : draft.kind === "store" ? (
          <StoreEditor draft={draft} check={check!} originalName={original?.id} onChange={setDraft} issues={issues} attempt={attempt} nameRef={nameRef} />
        ) : (
          <RegisteredEditor draft={draft} check={check!} info={info} loading={!sources && !sourcesError} originalName={original?.id} onChange={setDraft} issues={issues} attempt={attempt} onShowList={showList} listHint={listHint} />
        )}
      </Modal>
      {dialog}
    </>
  );
}
