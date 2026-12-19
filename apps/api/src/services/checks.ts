import { FAMILIES, isTrackerSource } from "@widgfred/schema";
import type { Db, DeviceRow } from "../db.ts";
import type { EventLog } from "../events.ts";
import { notFound } from "../http.ts";
import { localDay } from "../resolver/tracker.ts";
import { iso, type Clock } from "../types.ts";
import type { Pipeline } from "./pipeline.ts";
import { definitionQueueKey, type SerialQueue } from "./queue.ts";
import type { SnapshotService } from "./snapshots.ts";

export interface CheckRequest {
  definitionId: string;
  list: string;
  item: string;
  done: boolean;
}

/** "Check today": sets or clears today's check-in of a built-in list item, then makes snapshots and devices catch up. */
export function createCheckService(deps: {
  db: Db; events: EventLog; clock: Clock; snapshots: SnapshotService; pipeline: Pipeline;
  /** Shared with the value service: overlapping requests for the same (user, definition) run one after another. */
  serialized: SerialQueue;
}) {
  const { db, events, clock, snapshots, pipeline, serialized } = deps;

  return {
    /** 404 when the definition isn't published, isn't the device's user's, or has no such list or item. */
    set(device: DeviceRow, req: CheckRequest): Promise<{ done: boolean; day: string }> {
      const published = db.getPublished(req.definitionId);
      if (!published || published.userId !== device.userId) throw notFound("definition");
      const source = published.content.dataSources.find((ds) => isTrackerSource(ds) && ds.id === req.list);
      if (!source || !isTrackerSource(source) || !source.tracker.items.some((i) => i.id === req.item)) throw notFound("item");
      const user = db.getUser(device.userId)!;

      return serialized(definitionQueueKey(user.id, published.definitionId), async () => {
        const day = localDay(clock.now(), user.timeZone);
        const wrote = req.done
          ? db.setCheckin(user.id, published.definitionId, req.list, req.item, day, iso(clock.now()))
          : db.clearCheckin(user.id, published.definitionId, req.list, req.item, day);
        // Already in that state (a repeated tap, a second device): the stored snapshots already show it.
        if (!wrote) return { done: req.done, day };
        events.record("check.set", {
          deviceId: device.id, definitionId: published.definitionId,
          detail: { list: req.list, item: req.item, done: req.done, day },
        });
        // The next GET /v1/device/snapshots must already show the new state.
        try {
          const { changed } = await snapshots.refresh(user, published);
          if (changed.length > 0) pipeline.notifyDevices(user, published.definitionId, "snapshot.changed", changed);
        } catch {
          // The check-in is saved, so the answer stays 200. Drop the stored snapshots instead, so the next fetch
          // resolves them again with it rather than serving the old state.
          for (const family of FAMILIES) db.deleteSnapshot(user.id, published.definitionId, family);
        }
        return { done: req.done, day };
      });
    },
  };
}

export type CheckService = ReturnType<typeof createCheckService>;
