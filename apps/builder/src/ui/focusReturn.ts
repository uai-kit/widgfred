// Where focus goes when a dialog closes. Normally back to the element that opened it; when that is gone (deleted, or
// part of a closed popover) or was only <body>, to a fallback the caller names, else to a sensible region of the page.
import type { RefObject } from "react";

/** A caller-provided fallback: a CSS selector, a ref, or a function evaluated when the dialog closes (after the change was applied). */
export type ReturnFocus = RefObject<HTMLElement | null> | string | (() => HTMLElement | null | undefined);

/** Pages mark their main region with this attribute so focus has somewhere sensible to land. */
export const FOCUS_FALLBACK_SELECTOR = "[data-focus-fallback]";

export interface Focusable {
  isConnected: boolean;
  disabled?: boolean;
}

/** The first candidate that can take focus: on the page, not disabled, and not `<body>` itself. */
export function chooseReturnFocus<T extends Focusable>(candidates: readonly (T | null | undefined)[], body: unknown): T | undefined {
  return usableTargets(candidates, body)[0];
}

export function usableTargets<T extends Focusable>(candidates: readonly (T | null | undefined)[], body: unknown): T[] {
  return candidates.filter((c): c is T => !!c && c !== body && c.isConnected && !c.disabled);
}

/** After removing row `removed` from a list that now has `remaining` rows: the row to focus, or -1 for none. */
export function focusIndexAfterRemoval(removed: number, remaining: number): number {
  return remaining === 0 ? -1 : Math.min(removed, remaining - 1);
}

function resolve(returnFocus: ReturnFocus | undefined): HTMLElement | null {
  if (returnFocus === undefined) return null;
  if (typeof returnFocus === "string") return document.querySelector<HTMLElement>(returnFocus);
  if (typeof returnFocus === "function") return returnFocus() ?? null;
  return returnFocus.current;
}

/** Focus `el`, making a plain container (heading, region) focusable first. */
function focusEl(el: HTMLElement): boolean {
  if (el.tabIndex < 0 && !el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
  el.focus({ preventScroll: true });
  return document.activeElement === el;
}

const lost = () => !document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected;

function restoreOnce(opener: Element | null, returnFocus: ReturnFocus | undefined, dialogOpen: () => boolean) {
  // Another dialog is still open (a confirmation closing over a form): never move focus behind it.
  if (dialogOpen()) {
    if (opener instanceof HTMLElement && opener.isConnected) focusEl(opener);
    return;
  }
  const candidates = [
    opener instanceof HTMLElement ? opener : null,
    resolve(returnFocus),
    document.querySelector<HTMLElement>(FOCUS_FALLBACK_SELECTOR),
    document.querySelector<HTMLElement>("main h1, h1"),
    document.querySelector<HTMLElement>("main"),
  ];
  for (const target of usableTargets(candidates, document.body)) if (focusEl(target)) return;
}

/** After the first pass: place focus again if it was lost, or if it only reached a generic page fallback. */
export function needsSecondPass<T extends Focusable>(active: T | null, body: unknown, genericFallbacks: readonly (T | null)[]): boolean {
  return !active || active === body || !active.isConnected || genericFallbacks.includes(active);
}

/**
 * Called when a dialog closes. It can run mid-commit: the opener may be removed by the very change the dialog
 * confirmed, and the caller's fallback (a re-mounted button) may not exist yet. So it runs once more a moment later
 * when focus is lost or only reached a generic page region.
 */
export function restoreFocus(opener: Element | null, returnFocus: ReturnFocus | undefined, dialogOpen: () => boolean = () => false): void {
  restoreOnce(opener, returnFocus, dialogOpen);
  setTimeout(() => {
    const generic = [
      document.querySelector<HTMLElement>(FOCUS_FALLBACK_SELECTOR),
      document.querySelector<HTMLElement>("main h1, h1"),
      document.querySelector<HTMLElement>("main"),
    ];
    if (needsSecondPass(document.activeElement as HTMLElement | null, document.body, generic)) restoreOnce(opener, returnFocus, dialogOpen);
  }, 0);
}
