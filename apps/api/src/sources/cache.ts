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

const MAX_ENTRIES = 100;

/**
 * TTL cache plus coalescing for loads that are identified by an opaque key (web API sources: a hash of the resolved
 * request). Failures are neither cached nor kept: the next call tries again. `cacheable` can veto storing a value
 * (it is still returned and still shared with callers waiting on the same load).
 */
export function createLoadCache<T>(clock: Clock, ttlMs: number, cacheable: (value: T) => boolean = () => true) {
  const entries = new Map<string, { expiresAt: number; value: T }>();
  const inflight = new Map<string, Promise<T>>();

  return {
    get(key: string, load: () => Promise<T>): Promise<T> {
      const hit = entries.get(key);
      if (hit && hit.expiresAt > clock.now()) return Promise.resolve(hit.value);
      const pending = inflight.get(key);
      if (pending) return pending;

      const promise: Promise<T> = load()
        .then((value) => {
          if (!cacheable(value)) return value;
          const now = clock.now();
          for (const [k, e] of entries) if (e.expiresAt <= now) entries.delete(k);
          if (entries.size >= MAX_ENTRIES) entries.delete(entries.keys().next().value!);
          entries.set(key, { value, expiresAt: now + ttlMs });
          return value;
        })
        .finally(() => inflight.delete(key));
      inflight.set(key, promise);
      return promise;
    },
  };
}
