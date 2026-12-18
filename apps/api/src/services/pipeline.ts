import type { Family } from "@widgfred/schema";
import type { Db, PublishedRow } from "../db.ts";
import type { EventLog } from "../events.ts";
import type { PushCause, PushDispatcher } from "../push/index.ts";
import type { Resolver } from "../resolver/index.ts";
import type { Sources } from "../sources/index.ts";
import type { User } from "../types.ts";
import type { SnapshotService } from "./snapshots.ts";

export interface WebhookEvent {
  type: string;
  subscriptionKeys: string[];
  occurredAt?: string;
}

/**
 * Webhook → affected definitions → re-resolve → diff by hash → debounced push per device.
 * The "subscription index" is computed on demand: a definition listens to the keys its data
 * sources produce for a given user (params can depend on `{{ user.* }}`), so there is nothing to keep in sync.
 */
export function createPipeline(deps: {
  db: Db; events: EventLog; resolver: Resolver; sources: Sources; snapshots: SnapshotService; dispatcher: PushDispatcher;
}) {
  const { db, events, resolver, sources, snapshots, dispatcher } = deps;

  /** Schedules one debounced push per device that placed this definition (in one of `families`, default all). */
  function notifyDevices(user: User, definitionId: string, cause: PushCause["reason"], families?: Family[]): void {
    const devices = new Set(
      db.listInstancesOfDefinition(definitionId, user.id)
        .filter((i) => !families || families.includes(i.family))
        .map((i) => i.deviceId),
    );
    for (const deviceId of devices) dispatcher.schedule(deviceId, { definitionId, reason: cause });
  }

  async function reresolve(user: User, published: PublishedRow): Promise<void> {
    const { changed } = await snapshots.refresh(user, published);
    if (changed.length > 0) notifyDevices(user, published.definitionId, "snapshot.changed", changed);
  }

  return {
    notifyDevices,

    /** Returns the number of (user, definition) pairs that were re-resolved. */
    async ingest(event: WebhookEvent): Promise<number> {
      events.record("event.received", {
        detail: { type: event.type, subscriptionKeys: event.subscriptionKeys, occurredAt: event.occurredAt ?? null },
      });
      // The signal says upstream data changed: don't let the TTL cache serve the old numbers.
      sources.invalidate(event.subscriptionKeys);

      let affected = 0;
      for (const user of db.listUsers()) {
        for (const published of db.listPublished(user.id)) {
          const keys = await resolver.subscriptionKeys(published.content, user);
          if (!keys.some((k) => event.subscriptionKeys.includes(k))) continue;
          affected++;
          await reresolve(user, published);
        }
      }
      return affected;
    },
  };
}

export type Pipeline = ReturnType<typeof createPipeline>;
