import { FAMILIES, isStoreSource, type StoreItem, type WidgetDefinition } from "@widgfred/schema";
import type { Db, DeviceRow } from "../db.ts";
import type { EventLog } from "../events.ts";
import { HttpError, notFound } from "../http.ts";
import { currentValue, maxOf, readValue } from "../resolver/store.ts";
import { localDay } from "../resolver/tracker.ts";
import { iso, type Clock } from "../types.ts";
import type { Pipeline } from "./pipeline.ts";
import { definitionQueueKey, type SerialQueue } from "./queue.ts";
import type { SnapshotService } from "./snapshots.ts";

/** Exactly one of `add`, `set` (an option id, or `null` to clear) and `today` (the route checks that). */
export interface ValueRequest {
  definitionId: string;
  store: string;
  item: string;
  add?: number;
  set?: string | null;
  today?: true;
  requestId?: string;
}

type Operation = { op: "add"; add: number } | { op: "set"; set: string } | { op: "clear" } | { op: "today" };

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

  return {
    /**
     * 404 when the definition isn't published, isn't the device's user's, or has no such store or item; 400
     * `invalid_change` when the operation doesn't fit the item. Answers the item's value after the change.
     */
    set(device: DeviceRow, req: ValueRequest): Promise<{ value: number | string | null; day: string }> {
      const published = db.getPublished(req.definitionId);
      if (!published || published.userId !== device.userId) throw notFound("definition");
      const user = db.getUser(device.userId)!;
      const { definitionId } = published;

      /** The day a value of `item` is stored under: the user's day, `""` for a date. */
      const dayOf = (i: StoreItem): string => (i.kind === "date" ? "" : localDay(clock.now(), user.timeZone));
      const answer = (store: string, i: StoreItem) => {
        const day = dayOf(i);
        return { value: currentValue(i, db.getStoreValue(user.id, definitionId, store, i.id, day)), day };
      };

      return serialized(definitionQueueKey(user.id, definitionId), async () => {
        const at = iso(clock.now());
        if (req.requestId !== undefined) {
          // A retry of a tap that was already handled: answer the value of the item it was recorded with.
          const seen = db.getStoreRequest(user.id, definitionId, req.requestId, at);
          if (seen) {
            const recorded = storeItem(published.content, seen.store, seen.item);
            return recorded ? answer(seen.store, recorded) : { value: null, day: "" };
          }
        }
        // Checked after the retry lookup, so a retry answers even if its body no longer fits (S4).
        const hasStore = published.content.dataSources.some((ds) => isStoreSource(ds) && ds.id === req.store);
        if (!hasStore) throw notFound("store");
        const item = storeItem(published.content, req.store, req.item);
        if (!item) throw notFound("item");
        const operation = operationOf(item, req);

        const day = dayOf(item);
        const raw = db.getStoreValue(user.id, definitionId, req.store, item.id, day);
        const write = (value: string) => db.putStoreValue(user.id, definitionId, req.store, item.id, day, value, at);
        const remove = () => db.deleteStoreValue(user.id, definitionId, req.store, item.id, day);
        let changed = false;
        let eventValue: number | string | null = null;
        switch (operation.op) {
          case "add": {
            const current = (readValue(item, raw) as number | undefined) ?? 0;
            const next = Math.min(Math.max(current + operation.add, 0), maxOf(item as Extract<StoreItem, { kind: "count" }>));
            eventValue = next;
            if (next === current) break; // clamped: nothing changes
            if (next === 0) remove();
            else write(String(next));
            changed = true;
            break;
          }
          case "set":
            eventValue = operation.set;
            if (readValue(item, raw) === operation.set) break;
            write(operation.set);
            changed = true;
            break;
          case "clear":
            changed = remove(); // the row goes; a date falls back to its authored date
            break;
          case "today": {
            const today = localDay(clock.now(), user.timeZone);
            eventValue = today;
            if (raw === today) break;
            write(today);
            changed = true;
            break;
          }
        }
        if (req.requestId !== undefined) db.putStoreRequest(user.id, definitionId, req.requestId, req.store, item.id, at);
        const result = answer(req.store, item);
        // Nothing changed (a repeated tap, a clamped add, a second device): the stored snapshots already show it.
        if (!changed) return result;

        events.record("value.set", {
          deviceId: device.id, definitionId,
          detail: { store: req.store, item: item.id, kind: item.kind, value: eventValue, day },
        });
        // The next GET /v1/device/snapshots must already show the new value.
        try {
          const { changed: families } = await snapshots.refresh(user, db.getPublished(definitionId) ?? published);
          if (families.length > 0) pipeline.notifyDevices(user, definitionId, "snapshot.changed", families);
        } catch {
          // The value is saved, so the answer stays 200. Drop the stored snapshots instead, so the next fetch
          // resolves them again with it rather than serving the old value.
          for (const family of FAMILIES) db.deleteSnapshot(user.id, definitionId, family);
        }
        return result;
      });
    },
  };
}

export type ValueService = ReturnType<typeof createValueService>;
