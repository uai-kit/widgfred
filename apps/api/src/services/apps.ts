import { appHome, FAMILIES, isHttpSource, isTrackerSource, type Family, type WidgetDefinition } from "@widgfred/schema";
import type { Db, DeviceRow, PublishedRow } from "../db.ts";
import { notFound } from "../http.ts";
import { analyzeTemplate, authorityOf } from "../sources/secrets.ts";
import type { EventLogEntry, EventType } from "../types.ts";

export type Permission =
  | { kind: "network"; host: string }
  | { kind: "secret"; name: string }
  | { kind: "checkins" }
  | { kind: "push" };

export interface AppInfo {
  id: string;
  name: string;
  description?: string;
  app?: WidgetDefinition["app"];
  version: number;
  publishedAt?: string;
  families: Family[];
  screens: string[];
  home?: string;
  permissions: Permission[];
  data: { lists: { id: string; items: number; checkins: number; since?: string }[] };
}

export interface ActivityEntry {
  at: string;
  type: EventType;
  family?: Family;
  detail?: Record<string, string | number | boolean>;
  thisDevice: boolean;
}

/** The event types the device shows. Anything else (push, not_modified, unchanged, ...) never reaches it. */
const ACTIVITY_TYPES: EventType[] = ["definition.published", "snapshot.resolved", "snapshot.fetched", "screen.opened", "check.set"];

/** The host a URL template reaches, when it is the author's own literal text; undefined when it can't be told. */
function hostOf(template: string): string | undefined {
  const { pieces } = analyzeTemplate(template);
  if (!authorityOf(pieces).every((p) => "text" in p)) return undefined; // a binding in the site address
  const flat = pieces.map((p) => ("text" in p ? p.text : "x")).join("");
  try {
    return new URL(flat).hostname || undefined;
  } catch {
    return undefined;
  }
}

function permissionsOf(content: WidgetDefinition): Permission[] {
  const hosts = new Set<string>();
  const secrets = new Set<string>();
  for (const ds of content.dataSources) {
    if (!isHttpSource(ds)) continue;
    const host = hostOf(ds.http.url);
    if (host) hosts.add(host);
    for (const template of [ds.http.url, ...Object.values(ds.http.headers ?? {})]) {
      for (const piece of analyzeTemplate(template).pieces) if ("secret" in piece) secrets.add(piece.secret);
    }
  }
  return [
    ...[...hosts].map((host): Permission => ({ kind: "network", host })),
    ...[...secrets].map((name): Permission => ({ kind: "secret", name })),
    ...(content.dataSources.some(isTrackerSource) ? [{ kind: "checkins" } as const] : []),
    { kind: "push" },
  ];
}

/** What the app hub shows about one published definition of the device's user. */
export function createAppService(deps: { db: Db }) {
  const { db } = deps;

  /** 404 unless the definition is published and belongs to the device's user. */
  function owned(device: DeviceRow, definitionId: string): PublishedRow {
    const published = db.getPublished(definitionId);
    if (!published || published.userId !== device.userId) throw notFound("definition");
    return published;
  }

  /** The allow-listed detail of one event: nothing of the stored detail_json is passed on as is. */
  function detailOf(e: EventLogEntry, content: WidgetDefinition): ActivityEntry["detail"] {
    const d = e.detail;
    switch (e.type) {
      case "definition.published":
      case "snapshot.resolved":
        return typeof d.version === "number" ? { version: d.version } : {};
      case "screen.opened":
        return typeof d.screen === "string" ? { screen: d.screen } : {};
      case "check.set": {
        if (typeof d.list !== "string" || typeof d.item !== "string" || typeof d.done !== "boolean" || typeof d.day !== "string") return {};
        const source = content.dataSources.find((ds) => isTrackerSource(ds) && ds.id === d.list);
        const name = source && isTrackerSource(source) ? source.tracker.items.find((i) => i.id === d.item)?.name : undefined;
        return { list: d.list, item: d.item, ...(name !== undefined && { itemName: name }), done: d.done, day: d.day };
      }
      default:
        return {};
    }
  }

  return {
    /** 404 unless the definition is published and the device user's. */
    assertOwned(device: DeviceRow, definitionId: string): void {
      owned(device, definitionId);
    },

    info(device: DeviceRow, definitionId: string): AppInfo {
      const { version, content } = owned(device, definitionId);
      const home = appHome(content);
      const publishedAt = db.publishedAt(definitionId, version);
      return {
        id: definitionId,
        name: content.name,
        ...(content.description !== undefined && { description: content.description }),
        ...(content.app !== undefined && { app: content.app }),
        version,
        ...(publishedAt !== undefined && { publishedAt }),
        families: FAMILIES.filter((f) => content.families[f]),
        screens: Object.keys(content.screens ?? {}),
        ...(home !== undefined && { home }),
        permissions: permissionsOf(content),
        data: {
          lists: content.dataSources.filter(isTrackerSource).map((ds) => {
            const { count, since } = db.checkinStats(device.userId, definitionId, ds.id);
            return { id: ds.id, items: ds.tracker.items.length, checkins: count, ...(since !== undefined && { since }) };
          }),
        },
      };
    },

    /** Newest first. Events of a definition belong to its owner, so the ownership check is the user filter. */
    activity(device: DeviceRow, definitionId: string, limit: number): ActivityEntry[] {
      const { content } = owned(device, definitionId);
      return db.listDefinitionEvents(definitionId, ACTIVITY_TYPES, limit).map((e) => {
        const detail = detailOf(e, content);
        return {
          at: e.at,
          type: e.type,
          ...(e.family !== undefined && { family: e.family }),
          ...(detail !== undefined && { detail }),
          thisDevice: e.deviceId !== undefined && e.deviceId === device.id,
        };
      });
    },
  };
}

export type AppService = ReturnType<typeof createAppService>;
