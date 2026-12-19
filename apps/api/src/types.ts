import type { Family } from "@widgfred/schema";

export interface User {
  id: string;
  name: string;
  locale: string;
  timeZone: string;
  defaultHotel: string;
}

/** Time source. Injected so tests can drive debounce windows and expiry deterministically. */
export interface Clock {
  now(): number;
  /** Schedules `fn`; returns a cancel function. */
  setTimeout(fn: () => void, ms: number): () => void;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  // Global lookups happen at call time on purpose, so vitest fake timers work.
  setTimeout(fn, ms) {
    const handle = setTimeout(fn, ms);
    handle.unref();
    return () => clearTimeout(handle);
  },
};

export const iso = (ms: number): string => new Date(ms).toISOString();

export const EVENT_TYPES = [
  "event.received",
  "snapshot.resolved",
  "snapshot.unchanged",
  "push.scheduled",
  "push.sent",
  "push.failed",
  "snapshot.fetched",
  "snapshot.not_modified",
  "screen.opened",
  "device.paired",
  "device.revoked",
  "definition.published",
  "check.set",
  "value.set",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export interface EventLogEntry {
  id: number;
  at: string;
  type: EventType;
  deviceId?: string;
  definitionId?: string;
  family?: Family;
  detail: Record<string, unknown>;
}
