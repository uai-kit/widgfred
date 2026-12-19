import { FAMILIES } from "@widgfred/schema";
import type { Db, PublishedRow } from "../db.ts";
import { HttpError } from "../http.ts";
import { addDays, localDay } from "../resolver/tracker.ts";
import type { User } from "../types.ts";
import type { Pipeline } from "./pipeline.ts";
import type { SnapshotService } from "./snapshots.ts";

/**
 * The day a tap is written on: the phone's `day` when it is the user's today or yesterday (profile time zone),
 * else 400 `too_late`. Without a `day`, the user's today.
 */
export function tapDay(nowMs: number, timeZone: string, day: string | undefined): string {
  const today = localDay(nowMs, timeZone);
  if (day === undefined) return today;
  if (day !== today && day !== addDays(today, -1)) {
    throw new HttpError(400, "too_late", `day must be today (${today}) or yesterday in the profile's time zone`);
  }
  return day;
}

/** A request id that was already used for the other kind of tap (a value for a check, or the reverse). */
export const requestConflict = (requestId: string) =>
  new HttpError(409, "request_conflict", `requestId "${requestId}" was already used for another kind of request`);

/**
 * After a value or check was saved: makes snapshots and devices catch up. The next GET /v1/device/snapshots must
 * already show the new state. The answer of the request stays 200 even if resolving fails: the stored snapshots are
 * dropped instead, so the next fetch resolves them again rather than serving the old state.
 */
export function createCatchUp(deps: { db: Db; snapshots: SnapshotService; pipeline: Pipeline }) {
  const { db, snapshots, pipeline } = deps;
  return async function catchUp(user: User, published: PublishedRow): Promise<void> {
    try {
      const { changed } = await snapshots.refresh(user, published);
      if (changed.length > 0) pipeline.notifyDevices(user, published.definitionId, "snapshot.changed", changed);
    } catch {
      for (const family of FAMILIES) db.deleteSnapshot(user.id, published.definitionId, family);
    }
  };
}

export type CatchUp = ReturnType<typeof createCatchUp>;
