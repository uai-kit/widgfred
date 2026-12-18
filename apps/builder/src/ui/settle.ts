// Small pure state helpers for async UI: settling a pending confirmation and ignoring results that arrive after a dialog closed.

/** Holds the single pending yes/no promise of `useConfirm`. A new one settles the earlier one with `false`. */
export function createSettler() {
  let resolve: ((ok: boolean) => void) | null = null;
  return {
    /** Registers the new pending answer; whatever was pending is answered `false` (it was replaced). */
    replace(next: (ok: boolean) => void): void {
      resolve?.(false);
      resolve = next;
    },
    /** Answers the pending promise (once). Calling it when nothing is pending does nothing. */
    settle(ok: boolean): void {
      const r = resolve;
      resolve = null;
      r?.(ok);
    },
  };
}

/** Remembers whether a dialog has been closed, so work that finishes later can tell. */
export function createCloseGuard() {
  let closed = false;
  return {
    open: () => { closed = false; },
    close: () => { closed = true; },
    isClosed: () => closed,
  };
}

/**
 * Runs `work`; when it finishes, `done` gets the result while the dialog is open, `late` once it was closed meanwhile
 * (so nothing navigates away from a page the user already returned to). `fail` learns whether it was closed.
 */
export async function runGuarded<T>(
  guard: { isClosed: () => boolean },
  work: () => Promise<T>,
  on: { done: (value: T) => void; late: (value: T) => void; fail: (error: unknown, closed: boolean) => void },
): Promise<void> {
  let value: T;
  try {
    value = await work();
  } catch (e) {
    on.fail(e, guard.isClosed());
    return;
  }
  if (guard.isClosed()) on.late(value);
  else on.done(value);
}
