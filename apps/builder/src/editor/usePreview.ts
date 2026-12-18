import type { ValidationIssue, WidgetDefinition } from "@widgfred/schema";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type PreviewResponse, type ScreenParams } from "../api.ts";
import { useDebounced } from "../ui/hooks.ts";

export interface PreviewState extends Partial<PreviewResponse> {
  issues: ValidationIssue[];
  loading: boolean;
  error?: Error;
}

/**
 * Resolves the draft through POST /v1/builder/preview, ~300 ms after the last edit.
 * `screenParams` picks the params each screen is resolved with (else the API uses the first `open` that targets it).
 * Keeps the last good snapshots visible while a new request is in flight or when it fails.
 */
export function usePreview(
  def: WidgetDefinition | null,
  data: "sample" | "live",
  screenParams?: ScreenParams,
  debounceMs = 300,
): PreviewState & { reload: () => void } {
  const debounced = useDebounced(def, debounceMs);
  const [state, setState] = useState<PreviewState>({ issues: [], loading: !!def });
  const [tick, setTick] = useState(0);
  const paramsKey = JSON.stringify(screenParams ?? {});

  useEffect(() => {
    if (!debounced) return;
    const ctrl = new AbortController();
    setState((s) => ({ ...s, loading: true }));
    api
      .preview(debounced, data, ctrl.signal, JSON.parse(paramsKey) as ScreenParams)
      .then((r) => setState({ snapshots: r.snapshots, screens: r.screens ?? {}, issues: r.issues, scope: r.scope, loading: false }))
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
  }, [debounced, data, tick, paramsKey]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}
