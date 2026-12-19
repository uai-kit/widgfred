import { isStoreSource, type StoreItem, type WidgetDefinition } from "@widgfred/schema";
import type { Db, DeviceRow } from "../db.ts";
import type { EventLog } from "../events.ts";
import { HttpError, notFound } from "../http.ts";
import { applyOperation, currentValue, encodeRaw, type StoreOperation } from "../resolver/store.ts";
import { localDay } from "../resolver/tracker.ts";
import { iso, type Clock } from "../types.ts";
import type { Pipeline } from "./pipeline.ts";
import { definitionQueueKey, type SerialQueue } from "./queue.ts";
import type { SnapshotService } from "./snapshots.ts";
import { createCatchUp, requestConflict, tapDay } from "./taps.ts";

/** Exactly one of `add`, `set` (an option id, or `null` to clear) and `today` (the route checks that). */
export interface ValueRequest {
  definitionId: string;
  store: string;
  item: string;
  add?: number;
  set?: string | null;
  today?: true;
  requestId?: string;
  /** The phone's day of the tap (`YYYY-MM-DD`): the user's today or yesterday, else 400 `too_late`. */
  day?: string;
}

type Operation = StoreOperation;

const invalidChange = (message: string) => new HttpError(400, "invalid_change", message);

/** The operation of a request, checked against the item's kind (and options). */
function operationOf(item: StoreItem, req: ValueRequest): Operation {
  if (req.add !== undefined) {
    if (item.kind !== "count") throw invalidChange(`can't add to "${item.id}": it is a ${item.kind} item and only count items take \`add\``);
    return { op: "add", add: req.add };
  }
  if (req.today !== undefined) {
    if (item.kind !== "date") throw invalidChange(`can't set "${item.id}" to today: it is a ${item.kind} item and only date items take \`today\``);
    return { op: "today" };
  }
  if (req.set === null) {
    if (item.kind === "count") throw invalidChange(`can't clear "${item.id}": it is a count item`);
    return { op: "clear" };
  }
  if (typeof req.set === "string") {
    if (item.kind !== "choice") throw invalidChange(`can't set "${item.id}" to an option: it is a ${item.kind} item and only choice items take an option id`);
    if (!item.options.some((o) => o.id === req.set)) throw invalidChange(`"${item.id}" has no option "${req.set}"`);
    return { op: "set", set: req.set };
  }
  throw invalidChange("a change needs one of `add`, `set` and `today`");
}

const storeItem = (content: WidgetDefinition, store: string, item: string): StoreItem | undefined => {
  const source = content.dataSources.find((ds) => isStoreSource(ds) && ds.id === store);
  return source && isStoreSource(source) ? source.store.items.find((i) => i.id === item) : undefined;
};

/** "Change a value": adds to, sets or clears an item of a built-in values store, then makes snapshots and devices catch up. */
export function createValueService(deps: {
  db: Db; events: EventLog; clock: Clock; snapshots: SnapshotService; pipeline: Pipeline; serialized: SerialQueue;
}) {
  const { db, events, clock, snapshots, pipeline, serialized } = deps;
  const catchUp = createCatchUp({ db, snapshots, pipeline });

  return {
    /**
     * 404 when the definition isn't published, isn't the device's user's, or has no such store or item; 400
     * `invalid_change` when the operation doesn't fit the item, 400 `too_late` for a `day` before yesterday (or after
     * today), 409 `request_conflict` when `requestId` was used for a check. Answers the item's value after the change.
     * A retry (same `requestId`) answers the recorded item on the recorded day and changes nothing; so does a tap whose
     * id an undo already left a marker for (after the usual checks of its body), on its own item and day.
     */
    set(device: DeviceRow, req: ValueRequest): Promise<{ value: number | string | null; day: string }> {
      const published = db.getPublished(req.definitionId);
      if (!published || published.userId !== device.userId) throw notFound("definition");
      const user = db.getUser(device.userId)!;
      const { definitionId } = published;

      /** The item's value on `day` (the day it is stored under: `""` for a date). */
      const answer = (store: string, i: StoreItem, day: string) =>
        ({ value: currentValue(i, db.getStoreValue(user.id, definitionId, store, i.id, day)), day });

      return serialized(definitionQueueKey(user.id, definitionId), async () => {
        const at = iso(clock.now());
        // A request id seen before: a retry of a value tap, or the marker an undo left because the tap hadn't arrived.
        const seen = req.requestId !== undefined ? db.getRequest(user.id, definitionId, req.requestId, at) : undefined;
        if (seen?.kind === "check") throw requestConflict(req.requestId!);
        if (seen?.kind === "value") {
          // A retry of a tap that was already handled: answer the item it was recorded with, on the day it was recorded for.
          const recorded = storeItem(published.content, seen.store, seen.item);
          return recorded ? answer(seen.store, recorded, seen.day ?? (recorded.kind === "date" ? "" : localDay(clock.now(), user.timeZone))) : { value: null, day: seen.day ?? "" };
        }
        // Checked after the retry lookup, so a retry answers even if its body no longer fits (S4).
        const hasStore = published.content.dataSources.some((ds) => isStoreSource(ds) && ds.id === req.store);
        if (!hasStore) throw notFound("store");
        const item = storeItem(published.content, req.store, req.item);
        if (!item) throw notFound("item");
        const operation = operationOf(item, req);

        const tapped = tapDay(clock.now(), user.timeZone, req.day);
        /** The day a value of `item` is stored under: the tap's day, `""` for a date. */
        const day = item.kind === "date" ? "" : tapped;
        // An undo got here first: the tap is checked as usual, then it changes nothing.
        if (seen) return answer(req.store, item, day);

        const raw = db.getStoreValue(user.id, definitionId, req.store, item.id, day);
        const applied = applyOperation(item, raw, operation, tapped);
        if (applied.changed) {
          if (applied.next === undefined) db.deleteStoreValue(user.id, definitionId, req.store, item.id, day);
          else db.putStoreValue(user.id, definitionId, req.store, item.id, day, applied.next, at);
        }
        if (req.requestId !== undefined) {
          // What it was and became (JSON text, `null` for none) is what an undo puts back; SQL NULL: nothing changed.
          db.putRequest(user.id, definitionId, req.requestId, {
            kind: "value", store: req.store, item: item.id, day,
            ...(applied.changed && { before: encodeRaw(raw), after: encodeRaw(applied.next) }),
          }, at);
        }
        const result = answer(req.store, item, day);
        // Nothing changed (a repeated tap, a clamped add, a second device): the stored snapshots already show it.
        if (!applied.changed) return result;

        events.record("value.set", {
          deviceId: device.id, definitionId,
          detail: { store: req.store, item: item.id, kind: item.kind, value: applied.value, day },
        });
        await catchUp(user, db.getPublished(definitionId) ?? published);
        return result;
      });
    },
  };
}

export type ValueService = ReturnType<typeof createValueService>;
