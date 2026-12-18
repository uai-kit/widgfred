// Dialogs: Modal (accessible dialog with focus trap, Esc, scroll lock, sticky footer, "unsaved changes" guard),
// ConfirmDialog (in-app replacement for window.confirm) and useConfirm (promise-style helper for handlers).
import { X } from "lucide-react";
import {
  createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode, type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { restoreFocus, type ReturnFocus } from "./focusReturn.ts";
import { createSettler } from "./settle.ts";

export type ModalSize = "sm" | "default" | "wide" | "xl";

export interface ModalProps {
  title: string;
  /** Called when the dialog should close (Esc, ✕, click outside, Cancel). With `dirty`, only after the user agrees to discard. */
  onClose: () => void;
  children?: ReactNode;
  /** `sm` for confirmations, `default` for short forms, `wide` for galleries, `xl` for two columns (children are `.modal-col`s). */
  size?: ModalSize;
  /** Sticky footer, right side: the primary action goes last. */
  footer?: ReactNode;
  /** Sticky footer, left side: Back or Delete. */
  footerStart?: ReactNode;
  /** One line under the title; also the dialog's accessible description. */
  description?: ReactNode;
  /** Unsaved changes: closing asks "Discard changes?" first. */
  dirty?: boolean;
  /** Element to focus on open (default: the first field, else the first control). */
  initialFocus?: RefObject<HTMLElement | null>;
  /** When this changes, focus moves to the first field again (for multi-step dialogs). */
  focusKey?: string | number;
  role?: "dialog" | "alertdialog";
  /**
   * Where focus goes on close when the opener is gone (it was deleted) or was only <body>: a selector, a ref or a function
   * (evaluated on close). Else the nearest `[data-focus-fallback]` region, or the page heading.
   */
  returnFocus?: ReturnFocus;
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const FIELDS = 'input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled])';

const visible = (el: HTMLElement) => el.getClientRects().length > 0;
const focusables = (root: HTMLElement | null, selector = FOCUSABLE) =>
  root ? Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(visible) : [];

// Only the top-most dialog reacts to the keyboard (a confirmation opens on top of a form).
const stack: symbol[] = [];

let locks = 0;
let previousOverflow = "";
function lockScroll() {
  if (locks++ === 0) {
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
}
function unlockScroll() {
  if (--locks === 0) document.body.style.overflow = previousOverflow;
}

const ModalContext = createContext<{ requestClose: () => void }>({ requestClose: () => {} });

/** Closes the surrounding Modal the same way ✕ does (so the "discard changes?" guard applies). */
export function CancelButton({ label = "Cancel" }: { label?: string }) {
  const { requestClose } = useContext(ModalContext);
  return <button type="button" className="btn" onClick={requestClose}>{label}</button>;
}

export function Modal({ title, onClose, children, size = "default", footer, footerStart, description, dirty, initialFocus, focusKey, role = "dialog", returnFocus }: ModalProps) {
  const id = useId();
  const titleId = `${id}-title`;
  const descId = `${id}-desc`;
  const dialog = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState(false);
  const latest = useRef({ onClose, dirty, returnFocus });
  latest.current = { onClose, dirty, returnFocus };
  // The element that opened the dialog gets focus back on close. Read during the first render, before any child can take focus.
  const trigger = useRef<Element | null>(null);
  if (trigger.current === null && typeof document !== "undefined") trigger.current = document.activeElement;

  const requestClose = useCallback(() => {
    if (latest.current.dirty) setAsking(true);
    else latest.current.onClose();
  }, []);
  const ctx = useRef({ requestClose }).current;

  useEffect(() => {
    const token = Symbol("modal");
    stack.push(token);
    lockScroll();
    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== token) return;
      if (e.key === "Escape") {
        e.preventDefault();
        requestClose();
        return;
      }
      if (e.key !== "Tab") return;
      const root = dialog.current;
      const items = focusables(root);
      if (!root || items.length === 0) {
        e.preventDefault();
        root?.focus();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      if (!root.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && (active === first || active === root)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      stack.splice(stack.indexOf(token), 1);
      unlockScroll();
      restoreFocus(trigger.current, latest.current.returnFocus, () => stack.length > 0);
    };
  }, [requestClose]);

  useEffect(() => {
    const target = initialFocus?.current ?? focusables(body.current, FIELDS)[0] ?? focusables(body.current)[0] ?? focusables(dialog.current)[0] ?? dialog.current;
    target?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);

  const node = (
    <>
      <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && requestClose()}>
        <ModalContext.Provider value={ctx}>
          <div
            ref={dialog} className={`modal modal-${size}`} role={role} aria-modal="true" tabIndex={-1}
            aria-labelledby={titleId} aria-describedby={description ? descId : undefined}
          >
            <header className="modal-head">
              <div className="modal-titles">
                <h2 id={titleId}>{title}</h2>
                {description && <p id={descId} className="modal-desc">{description}</p>}
              </div>
              <button type="button" className="icon-btn" aria-label="Close" onClick={requestClose}><X size={18} /></button>
            </header>
            {children !== undefined && children !== null && (
              <div ref={body} className={`modal-body${size === "xl" ? " modal-body-split" : ""}`}>{children}</div>
            )}
            {(footer || footerStart) && (
              <footer className="modal-foot">
                <div className="modal-foot-start">{footerStart}</div>
                <div className="modal-foot-end">{footer}</div>
              </footer>
            )}
          </div>
        </ModalContext.Provider>
      </div>
      {asking && (
        <ConfirmDialog
          title="Discard your changes?" message="You have changes that aren’t saved yet. If you close this window they will be lost."
          confirmLabel="Discard changes" cancelLabel="Keep editing" destructive
          onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); latest.current.onClose(); }}
        />
      )}
    </>
  );
  // Rendered inline when there is no DOM (server-side render in tests).
  return typeof document === "undefined" ? node : createPortal(node, document.body);
}

export interface ConfirmOptions {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button; focus starts on Cancel. */
  destructive?: boolean;
  /** Where focus goes afterwards when what opened the dialog is gone (see Modal). */
  returnFocus?: ReturnFocus;
}

export function ConfirmDialog({ title, message, confirmLabel = "Confirm", cancelLabel = "Cancel", destructive, returnFocus, onConfirm, onCancel }: ConfirmOptions & {
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  return (
    <Modal
      size="sm" role="alertdialog" title={title} description={message} onClose={onCancel} initialFocus={destructive ? cancel : confirm}
      returnFocus={returnFocus}
      footer={
        <>
          <button type="button" ref={cancel} className="btn" onClick={onCancel}>{cancelLabel}</button>
          <button type="button" ref={confirm} className={`btn ${destructive ? "btn-danger" : "btn-primary"}`} onClick={onConfirm}>{confirmLabel}</button>
        </>
      }
    />
  );
}

/**
 * `const { ask, dialog } = useConfirm()`: render `{dialog}` once, then `if (!(await ask({...}))) return;` in a handler.
 * A newer `ask` answers the earlier one `false`, and so does unmounting, so no handler waits forever.
 */
export function useConfirm() {
  const [pending, setPending] = useState<ConfirmOptions>();
  const [settler] = useState(createSettler);
  useEffect(() => () => settler.settle(false), [settler]);
  const ask = useCallback(
    (options: ConfirmOptions) => new Promise<boolean>((resolve) => {
      settler.replace(resolve);
      setPending(options);
    }),
    [settler],
  );
  const answer = (ok: boolean) => {
    settler.settle(ok);
    setPending(undefined);
  };
  const dialog = pending ? <ConfirmDialog {...pending} onConfirm={() => answer(true)} onCancel={() => answer(false)} /> : null;
  return { ask, dialog };
}
