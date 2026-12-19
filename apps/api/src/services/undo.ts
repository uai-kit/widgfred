import { isStoreSource, type StoreItem } from "@widgfred/schema";
import type { Db, DeviceRow, RequestRow } from "../db.ts";
import type { EventLog } from "../events.ts";
import { HttpError, notFound } from "../http.ts";
import { currentValue, decodeRaw, readValue } from "../resolver/store.ts";
import { localDay } from "../resolver/tracker.ts";
import { iso, type Clock } from "../types.ts";
import type { Pipeline } from "./pipeline.ts";
import { definitionQueueKey, type SerialQueue } from "./queue.ts";
import type { SnapshotService } from "./snapshots.ts";
import { createCatchUp } from "./taps.ts";

/** How long after a request it can be undone. */
export const UNDO_WINDOW_MS = 15 * 60_000;
/**
 * Markers kept per (user, definition) within 24 h. A phone only undoes taps it made, so real use stays far below this;
 * the cap keeps a misbehaving client from growing `store_requests` without bound. Beyond it an unknown undo is a plain 404.
 */
export const MARKER_LIMIT = 100;

export interface UndoRequest {
  definitionId: string;
  requestId: string;
}

const conflict = (code: "changed_since" | "too_late", message: string) => new HttpError(409, code, message);

/**
 * "Undo": puts back the value (or check state) a recorded request replaced, when the item still has what the request
 * left, within 15 minutes. Runs in the same (user, definition) queue as the taps it undoes.
 */
export function createUndoService(deps: {
  db: Db; events: EventLog; clock: Clock; snapshots: SnapshotService; pipeline: Pipeline; serialized: SerialQueue;
}) {
  const { db, events, clock, snapshots, pipeline, serialized } = deps;
  const catchUp = createCatchUp({ db, snapshots, pipeline });

  return {
    /**
     * 404 when the definition isn't published or isn't the device's user's, or the `requestId` is unknown or expired
     * (an unknown one leaves a marker for 24 h, so the tap, if it arrives later, changes nothing; asking again answers
     * 404 again); 409 `too_late` after 15 minutes; 409 `changed_since` when the item no longer has what the request left.
     * Answers the item's state in the shape of the original endpoint, on the request's recorded day: `{ value, day }`
     * for a value request, `{ done, day }` for a check. Undoing twice, or undoing a request that changed nothing, is a
     * 200 no-op.
     */
    undo(device: DeviceRow, req: UndoRequest): Promise<{ value: number | string | null; day: string } | { done: boolean; day: string }> {
      const published = db.getPublished(req.definitionId);
      if (!published || published.userId !== device.userId) throw notFound("definition");
      const user = db.getUser(device.userId)!;
      const { definitionId, content } = published;

      const storeItem = (row: RequestRow): StoreItem | undefined => {
        const source = content.dataSources.find((ds) => isStoreSource(ds) && ds.id === row.store);
        return source && isStoreSource(source) ? source.store.items.find((i) => i.id === row.item) : undefined;
      };
      const dayOf = (row: RequestRow): string => row.day ?? localDay(clock.now(), user.timeZone);
      const checked = (row: RequestRow): boolean =>
        db.listCheckins(user.id, definitionId, row.store, { from: dayOf(row), to: dayOf(row) }).some((c) => c.item === row.item);
      /** The raw stored value of a value row's item, on the day it was written for (`""` for a date). */
      const rawOf = (row: RequestRow): string | undefined =>
        db.getStoreValue(user.id, definitionId, row.store, row.item, storeItem(row)?.kind === "date" ? "" : dayOf(row));
      const state = (row: RequestRow) => {
        if (row.kind === "check") return { done: checked(row), day: dayOf(row) };
        const item = storeItem(row);
        return { value: item ? currentValue(item, rawOf(row)) : null, day: item?.kind === "date" ? "" : dayOf(row) };
      };

      return serialized(definitionQueueKey(user.id, definitionId), async () => {
        const at = iso(clock.now());
        const row = db.getRequest(user.id, definitionId, req.requestId, at);
        if (!row) {
          // The tap may still be on its way: remember that it was undone, so it changes nothing when it arrives.
          if (db.countMarkers(user.id, definitionId, at) < MARKER_LIMIT) {
            db.putRequest(user.id, definitionId, req.requestId, { kind: "marker", store: "", item: "", undoneAt: at }, at);
          }
          throw notFound("request");
        }
        if (row.kind === "marker") throw notFound("request");
        // Already undone, or it changed nothing: nothing to put back (before any "unchanged since" check).
        if (row.undoneAt !== null || row.after === null) return state(row);
        if (Date.parse(at) - Date.parse(row.createdAt) > UNDO_WINDOW_MS) throw conflict("too_late", "this change can no longer be undone");

        const changedSince = () => conflict("changed_since", "this changed since, so it can't be undone");
        const before = decodeRaw(row.before ?? "null");
        const day = row.kind === "value" && storeItem(row)?.kind === "date" ? "" : dayOf(row);
        if (row.kind === "check") {
          if (checked(row) !== (JSON.parse(row.after) === true)) throw changedSince();
          const done = before === "true";
          if (done) db.setCheckin(user.id, definitionId, row.store, row.item, day, at);
          else db.clearCheckin(user.id, definitionId, row.store, row.item, day);
          db.markRequestUndone(user.id, definitionId, req.requestId, at);
          events.record("check.set", {
            deviceId: device.id, definitionId, detail: { list: row.store, item: row.item, done, day, undo: true },
          });
        } else {
          const item = storeItem(row);
          if (!item || rawOf(row) !== decodeRaw(row.after)) throw changedSince();
          if (before === undefined) db.deleteStoreValue(user.id, definitionId, row.store, row.item, day);
          else db.putStoreValue(user.id, definitionId, row.store, row.item, day, before, at);
          db.markRequestUndone(user.id, definitionId, req.requestId, at);
          events.record("value.set", {
            deviceId: device.id, definitionId,
            detail: {
              store: row.store, item: row.item, kind: item.kind,
              value: readValue(item, before) ?? (item.kind === "count" ? 0 : null), day, undo: true,
            },
          });
        }
        await catchUp(user, db.getPublished(definitionId) ?? published);
        return state(row);
      });
    },
  };
}

export type UndoService = ReturnType<typeof createUndoService>;
