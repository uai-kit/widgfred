import { useCallback, useEffect, useRef, useState } from "react";

export interface PollState<T> { data?: T; error?: Error; loading: boolean }

/**
 * Runs `fetcher` now and then every `intervalMs` while the tab is visible.
 * Changing `deps` restarts it. Keeps the last good data when a poll fails.
 */
export function usePolling<T>(
  fetcher: (signal: AbortSignal) => Promise<T>,
  intervalMs: number | null,
  deps: readonly unknown[] = [],
): PollState<T> & { reload: () => void } {
  const [state, setState] = useState<PollState<T>>({ loading: true });
  const [tick, setTick] = useState(0);
  const ref = useRef(fetcher);
  ref.current = fetcher;

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ctrl: AbortController | undefined;

    const schedule = () => {
      if (!stopped && intervalMs) timer = setTimeout(run, intervalMs);
    };
    const run = async () => {
      clearTimeout(timer);
      if (document.hidden) return schedule();
      ctrl?.abort();
      ctrl = new AbortController();
      try {
        const data = await ref.current(ctrl.signal);
        if (!stopped) setState({ data, loading: false });
      } catch (e) {
        if (stopped || (e instanceof DOMException && e.name === "AbortError")) return;
        setState((s) => ({ data: s.data, error: e as Error, loading: false }));
      }
      schedule();
    };
    const onVisible = () => {
      if (!document.hidden) void run();
    };
    document.addEventListener("visibilitychange", onVisible);
    void run();
    return () => {
      stopped = true;
      clearTimeout(timer);
      ctrl?.abort();
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalMs, tick, ...deps]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

/** Re-renders every `ms`, returning the current time. Used for countdowns and "5 min ago" labels. */
export function useClock(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** Calls `onOutside` when a mousedown happens outside `ref`, or Escape is pressed. */
export function useDismiss(ref: React.RefObject<HTMLElement | null>, onOutside: () => void, active = true): void {
  const cb = useRef(onOutside);
  cb.current = onOutside;
  useEffect(() => {
    if (!active) return;
    const down = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as globalThis.Node)) cb.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") cb.current();
    };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
    };
  }, [ref, active]);
}

/** Returns a copy of `value` that only changes after it stopped changing for `ms`. */
export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
