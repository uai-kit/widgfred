import { canonicalJson } from "@widgfred/schema";
import type { Clock } from "../types.ts";
import type { DataSource } from "./types.ts";

interface Entry {
  expiresAt: number;
  keys: string[];
  value: unknown;
}

interface Inflight {
  keys: string[];
  promise: Promise<unknown>;
}

/**
 * Per-source TTL cache plus request coalescing, keyed by (ref, params, user):
 * 1,000 devices of one user watching the same hotel cause one upstream call, and concurrent
 * resolves share a single in-flight request.
 */
export function withCache(source: DataSource, clock: Clock, ttlMs = 5000) {
  const entries = new Map<string, Entry>();
  const inflight = new Map<string, Inflight>();

  return {
    source,
    fetch(ctx: Parameters<DataSource["fetch"]>[0]): Promise<unknown> {
      const key = `${source.ref}|${canonicalJson(ctx.params)}|${ctx.user.id}`;
      const hit = entries.get(key);
      if (hit && hit.expiresAt > clock.now()) return Promise.resolve(hit.value);
      const pending = inflight.get(key);
      if (pending) return pending.promise;

      const keys = source.subscriptionKeys(ctx.params, ctx.user);
      const promise: Promise<unknown> = source.fetch(ctx)
        .then((value) => {
          // Skip the write when an invalidation dropped this request while it was in flight: the value may be stale.
          if (inflight.get(key)?.promise === promise) entries.set(key, { value, keys, expiresAt: clock.now() + ttlMs });
          return value;
        })
        .finally(() => {
          if (inflight.get(key)?.promise === promise) inflight.delete(key);
        });
      inflight.set(key, { keys, promise });
      return promise;
    },
    /** A change signal arrived: data for these keys is known to be stale, don't wait for the TTL. */
    invalidate(subscriptionKeys: string[]): void {
      const stale = (keys: string[]) => keys.some((k) => subscriptionKeys.includes(k));
      for (const [key, entry] of entries) if (stale(entry.keys)) entries.delete(key);
      for (const [key, request] of inflight) if (stale(request.keys)) inflight.delete(key);
    },
  };
}

export type CachedSource = ReturnType<typeof withCache>;
