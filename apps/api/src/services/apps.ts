import { appHome, FAMILIES, isHttpSource, isTrackerSource, type Family, type WidgetDefinition } from "@widgfred/schema";
import type { Db, DeviceRow, PublishedRow } from "../db.ts";
import { notFound } from "../http.ts";
import { analyzeTemplate } from "../sources/secrets.ts";
import type { EventLogEntry, EventType } from "../types.ts";

export type Permission =
  | { kind: "network"; host: string }
  /** A registered source (`ref`), by its title: data from the company's web app. */
  | { kind: "service"; name: string }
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

const BINDING = "\u0000";

/**
 * The host a URL template reaches, read from its text (no URL parsing, so a binding in the scheme, user part or port
 * keeps the literal host). A binding in the host shows as `*` (e.g. `*.zones.test`); `*` alone when the host can't be
 * told at all (the whole address comes from data), so the app page never leaves a site out.
 */
function hostOf(template: string): string {
  const flat = analyzeTemplate(template).pieces.map((p) => ("text" in p ? p.text : BINDING)).join("");
  const scheme = flat.indexOf("://");
  const rest = scheme < 0 ? flat : flat.slice(scheme + 3);
  const stop = rest.search(/[/?#]/);
  let host = stop < 0 ? rest : rest.slice(0, stop);
  host = host.slice(host.lastIndexOf("@") + 1); // user part
  host = host.replace(/:[0-9\u0000]*$/, ""); // port
  host = host.toLowerCase().replaceAll(BINDING, "*");
  return host === "" || /^\*+$/.test(host) ? "*" : host;
}

function permissionsOf(content: WidgetDefinition, serviceTitle: (ref: string) => string | undefined): Permission[] {
  const hosts = new Set<string>();
  const services = new Set<string>();
  const secrets = new Set<string>();
  for (const ds of content.dataSources) {
    if ("ref" in ds && typeof ds.ref === "string") {
      services.add(serviceTitle(ds.ref) ?? ds.ref);
      continue;
    }
    if (!isHttpSource(ds)) continue;
    hosts.add(hostOf(ds.http.url));
    for (const template of [ds.http.url, ...Object.values(ds.http.headers ?? {})]) {
      for (const piece of analyzeTemplate(template).pieces) if ("secret" in piece) secrets.add(piece.secret);
    }
  }
  return [
    ...[...hosts].map((host): Permission => ({ kind: "network", host })),
    ...[...services].map((name): Permission => ({ kind: "service", name })),
    ...[...secrets].map((name): Permission => ({ kind: "secret", name })),
    ...(content.dataSources.some(isTrackerSource) ? [{ kind: "checkins" } as const] : []),
    { kind: "push" },
  ];
}

/** What the app hub shows about one published definition of the device's user. */
export function createAppService(deps: { db: Db; serviceTitle: (ref: string) => string | undefined }) {
  const { db, serviceTitle } = deps;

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
        permissions: permissionsOf(content, serviceTitle),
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
