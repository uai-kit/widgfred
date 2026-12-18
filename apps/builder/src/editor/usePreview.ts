import type { ValidationIssue, WidgetDefinition } from "@widgfred/schema";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type PreviewResponse } from "../api.ts";
import { useDebounced } from "../ui/hooks.ts";

export interface PreviewState extends Partial<PreviewResponse> {
  issues: ValidationIssue[];
  loading: boolean;
  error?: Error;
}

/**
 * Resolves the draft through POST /v1/builder/preview, ~300 ms after the last edit.
 * Keeps the last good snapshots visible while a new request is in flight or when it fails.
 */
export function usePreview(def: WidgetDefinition | null, data: "sample" | "live", debounceMs = 300): PreviewState & { reload: () => void } {
  const debounced = useDebounced(def, debounceMs);
  const [state, setState] = useState<PreviewState>({ issues: [], loading: !!def });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!debounced) return;
    const ctrl = new AbortController();
    setState((s) => ({ ...s, loading: true }));
    api
      .preview(debounced, data, ctrl.signal)
      .then((r) => setState({ snapshots: r.snapshots, issues: r.issues, scope: r.scope, loading: false }))
      .catch((e: unknown) => {
        if (e instanceof DOMException && e.name === "AbortError") return;
        const err = e instanceof Error ? e : new Error(String(e));
        setState((s) => ({
          ...s,
          loading: false,
          error: err,
          // A 400 explains what is wrong with the draft: show it as issues, keep the last good render.
          issues: e instanceof ApiError && e.issues ? e.issues : s.issues,
        }));
      });
    return () => ctrl.abort();
  }, [debounced, data, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}
