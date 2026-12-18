import { FAMILIES, type Family, type ScreenSnapshot, type Snapshot, type ValidationIssue } from "@widgfred/schema";
import type { Db, DeviceRow, PublishedRow } from "../db.ts";
import type { EventLog } from "../events.ts";
import { HttpError } from "../http.ts";
import type { Resolver, ScreenParams } from "../resolver/index.ts";
import { iso, type Clock, type User } from "../types.ts";

export interface RefreshResult {
  /** Families whose render tree (hash) differs from what was stored. */
  changed: Family[];
  issues: ValidationIssue[];
}

/**
 * Snapshots are resolved per (user, definition, version, family) and shared by all of the user's devices.
 * Only the latest is kept per (user, definition, family); older versions are never served.
 */
export function createSnapshotService(deps: { db: Db; resolver: Resolver; events: EventLog; clock: Clock }) {
  const { db, resolver, events, clock } = deps;

  /** Re-resolves every family of a published definition with live data and stores the result. */
  async function refresh(user: User, published: PublishedRow): Promise<RefreshResult> {
    const { definitionId, version, content } = published;
    const result = await resolver.resolve({ definition: content, version, user, data: "live" });
    const changed: Family[] = [];

    for (const family of FAMILIES) {
      if (!content.families[family]) {
        db.deleteSnapshot(user.id, definitionId, family);
        continue;
      }
      const snapshot = result.snapshots[family];
      if (!snapshot) {
        // Keep serving the previous snapshot; a broken source must not blank the widget.
        const issues = result.issues.filter((i) => i.family === family || !i.family);
        events.record("snapshot.unchanged", { definitionId, family, detail: { reason: "resolve_failed", issues } });
        continue;
      }
      const previous = db.getSnapshot(user.id, definitionId, family);
      db.putSnapshot(user.id, snapshot, iso(clock.now()));
      if (previous?.hash === snapshot.hash) {
        events.record("snapshot.unchanged", { definitionId, family, detail: { hash: snapshot.hash, version } });
      } else {
        changed.push(family);
        events.record("snapshot.resolved", {
          definitionId, family, detail: { hash: snapshot.hash, previousHash: previous?.hash ?? null, version },
        });
      }
    }
    return { changed, issues: result.issues };
  }

  return {
    refresh,

    /** The snapshot a device should render now, or undefined when the definition/family isn't published. */
    async forDevice(device: DeviceRow, definitionId: string, family: Family): Promise<Snapshot | undefined> {
      const published = db.getPublished(definitionId);
      if (!published || published.userId !== device.userId || !published.content.families[family]) return undefined;
      const user = db.getUser(device.userId)!;

      let row = db.getSnapshot(user.id, definitionId, family);
      // Missing (first fetch, or the live resolve failed at publish), from an older version, or past its
      // nextRefresh (nothing pushed it): resolve now so the device never loops on an expired date.
      if (!row || row.version !== published.version || Date.parse(row.snapshot.nextRefresh) <= clock.now()) {
        const { issues } = await refresh(user, published);
        row = db.getSnapshot(user.id, definitionId, family);
        if (!row) throw new HttpError(502, "resolve_failed", "could not resolve the snapshot", issues);
      }
      return row.snapshot;
    },

    /** A screen resolved live for the device's user, or undefined when the definition isn't published or has no such screen. */
    async screenForDevice(
      device: DeviceRow, definitionId: string, screen: string, params: ScreenParams,
    ): Promise<ScreenSnapshot | undefined> {
      const published = db.getPublished(definitionId);
      if (!published || published.userId !== device.userId || !Object.hasOwn(published.content.screens ?? {}, screen)) return undefined;
      const user = db.getUser(device.userId)!;
      const { snapshot, issues } = await resolver.resolveScreen({
        definition: published.content, version: published.version, user, data: "live", screen, params,
      });
      if (!snapshot) throw new HttpError(502, "resolve_failed", "could not resolve the screen", issues);
      return snapshot;
    },
  };
}

export type SnapshotService = ReturnType<typeof createSnapshotService>;
