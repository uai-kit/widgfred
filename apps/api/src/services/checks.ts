import { isTrackerSource } from "@widgfred/schema";
import type { Db, DeviceRow } from "../db.ts";
import type { EventLog } from "../events.ts";
import { notFound } from "../http.ts";
import { localDay } from "../resolver/tracker.ts";
import { iso, type Clock } from "../types.ts";
import type { Pipeline } from "./pipeline.ts";
import { definitionQueueKey, type SerialQueue } from "./queue.ts";
import type { SnapshotService } from "./snapshots.ts";
import { createCatchUp, requestConflict, tapDay } from "./taps.ts";

export interface CheckRequest {
  definitionId: string;
  list: string;
  item: string;
  done: boolean;
  /** Remembered for 24 h with the state before and after (an undo puts it back); a reused id is a no-op. */
  requestId?: string;
  /** The phone's day of the tap (`YYYY-MM-DD`): the user's today or yesterday, else 400 `too_late`. */
  day?: string;
}

/** "Check today": sets or clears a day's check-in of a built-in list item, then makes snapshots and devices catch up. */
export function createCheckService(deps: {
  db: Db; events: EventLog; clock: Clock; snapshots: SnapshotService; pipeline: Pipeline;
  /** Shared with the value service: overlapping requests for the same (user, definition) run one after another. */
  serialized: SerialQueue;
}) {
  const { db, events, clock, snapshots, pipeline, serialized } = deps;
  const catchUp = createCatchUp({ db, snapshots, pipeline });

  return {
    /**
     * 404 when the definition isn't published, isn't the device's user's, or has no such list or item; 400 `too_late`
     * for a `day` before yesterday (or after today); 409 `request_conflict` when `requestId` was used for a value.
     * A retry (same `requestId`) answers the recorded item's state on the recorded day and changes nothing; so does a
     * tap whose id an undo already left a marker for (after the usual checks of its body), on its own item and day.
     */
    set(device: DeviceRow, req: CheckRequest): Promise<{ done: boolean; day: string }> {
      const published = db.getPublished(req.definitionId);
      if (!published || published.userId !== device.userId) throw notFound("definition");
      const user = db.getUser(device.userId)!;
      const definitionId = published.definitionId;

      const isDone = (list: string, item: string, day: string): boolean =>
        db.listCheckins(user.id, definitionId, list, { from: day, to: day }).some((c) => c.item === item);

      return serialized(definitionQueueKey(user.id, definitionId), async () => {
        const at = iso(clock.now());
        const seen = req.requestId !== undefined ? db.getRequest(user.id, definitionId, req.requestId, at) : undefined;
        if (seen?.kind === "value") throw requestConflict(req.requestId!);
        if (seen?.kind === "check") {
          const day = seen.day ?? localDay(clock.now(), user.timeZone);
          return { done: isDone(seen.store, seen.item, day), day };
        }

        const source = published.content.dataSources.find((ds) => isTrackerSource(ds) && ds.id === req.list);
        if (!source || !isTrackerSource(source) || !source.tracker.items.some((i) => i.id === req.item)) throw notFound("item");
        const day = tapDay(clock.now(), user.timeZone, req.day);
        // An undo got here first: the tap is checked as usual, then it changes nothing.
        if (seen) return { done: isDone(req.list, req.item, day), day };

        const wrote = req.done
          ? db.setCheckin(user.id, definitionId, req.list, req.item, day, at)
          : db.clearCheckin(user.id, definitionId, req.list, req.item, day);
        if (req.requestId !== undefined) {
          db.putRequest(user.id, definitionId, req.requestId, {
            kind: "check", store: req.list, item: req.item, day,
            ...(wrote && { before: String(!req.done), after: String(req.done) }),
          }, at);
        }
        // Already in that state (a repeated tap, a second device): the stored snapshots already show it.
        if (!wrote) return { done: req.done, day };
        events.record("check.set", {
          deviceId: device.id, definitionId,
          detail: { list: req.list, item: req.item, done: req.done, day },
        });
        await catchUp(user, published);
        return { done: req.done, day };
      });
    },
  };
}

export type CheckService = ReturnType<typeof createCheckService>;
