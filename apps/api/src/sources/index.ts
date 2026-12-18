import type { Clock } from "../types.ts";
import { createBookingsTodaySource, type BookingsSourceDeps } from "./bookingsToday.ts";
import { createNewsTopSource } from "./newsTop.ts";
import { withCache, type CachedSource } from "./cache.ts";

export type { DataSource, SourceParams } from "./types.ts";
export type { CachedSource } from "./cache.ts";

/** The registry of data sources builder users can pick from. Add new `ds_*` sources here. */
export function createSources(deps: BookingsSourceDeps & { clock: Clock }) {
  const sources = new Map<string, CachedSource>(
    [createBookingsTodaySource(deps), createNewsTopSource(deps)].map((s) => [s.ref, withCache(s, deps.clock)]),
  );
  return {
    list: () => [...sources.values()].map((s) => s.source),
    get: (ref: string) => sources.get(ref),
    invalidate(subscriptionKeys: string[]): void {
      for (const s of sources.values()) s.invalidate(subscriptionKeys);
    },
  };
}

export type Sources = ReturnType<typeof createSources>;
