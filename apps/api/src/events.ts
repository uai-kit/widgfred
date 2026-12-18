import type { Family } from "@widgfred/schema";
import type { Db } from "./db.ts";
import { iso, type Clock, type EventType } from "./types.ts";

export interface EventFields {
  deviceId?: string;
  definitionId?: string;
  family?: Family;
  detail?: Record<string, unknown>;
}

/** Append-only log the builder reads to show event → resolve → push → fetch, per device. */
export function createEventLog(db: Db, clock: Clock) {
  return {
    record(type: EventType, fields: EventFields = {}): void {
      db.insertEvent({ at: iso(clock.now()), type, ...fields });
    },
  };
}

export type EventLog = ReturnType<typeof createEventLog>;
