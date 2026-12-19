import { appHome, FAMILIES, isHttpSource, isStoreSource, isTrackerSource, type Family, type WidgetDefinition } from "@widgfred/schema";
import type { Db, DeviceRow, PublishedRow } from "../db.ts";
import { notFound } from "../http.ts";
import { readValue } from "../resolver/store.ts";
import { localDay } from "../resolver/tracker.ts";
import { analyzeTemplate } from "../sources/secrets.ts";
import type { Clock, EventLogEntry, EventType } from "../types.ts";

export type Permission =
  | { kind: "network"; host: string }
  /** A registered source (`ref`), by its title: data from the company's web app. */
  | { kind: "service"; name: string }
  | { kind: "secret"; name: string }
  | { kind: "checkins" }
  /** The app has built-in values: it saves what the user logs. */
  | { kind: "values" }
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
  data: {
    lists: { id: string; items: number; checkins: number; since?: string }[];
    /** Only for apps with built-in values. `entries` are the stored values of items that still exist and fit. */
    stores?: { id: string; items: number; entries: number; since?: string }[];
  };
}

export interface ActivityEntry {
  at: string;
  type: EventType;
  family?: Family;
  /** `null` only in `value.set` (a cleared value). */
  detail?: Record<string, string | number | boolean | null>;
  thisDevice: boolean;
}

/** The event types the device shows. Anything else (push, not_modified, unchanged, ...) never reaches it. */
const ACTIVITY_TYPES: EventType[] = ["definition.published", "snapshot.resolved", "snapshot.fetched", "screen.opened", "check.set", "value.set"];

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
    if (isStoreSource(ds)) continue; // no registered source: nothing leaves the account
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
    ...(content.dataSources.some(isStoreSource) ? [{ kind: "values" } as const] : []),
    { kind: "push" },
  ];
}

/** What the app hub shows about one published definition of the device's user. */
export function createAppService(deps: { db: Db; clock: Clock; serviceTitle: (ref: string) => string | undefined }) {
  const { db, clock, serviceTitle } = deps;

  /** 404 unless the definition is published and belongs to the device's user. */
  function owned(device: DeviceRow, definitionId: string): PublishedRow {
    const published = db.getPublished(definitionId);
    if (!published || published.userId !== device.userId) throw notFound("definition");
    return published;
  }

  /** The allow-listed detail of one event: nothing of the stored detail_json is passed on as is. */
  function detailOf(e: EventLogEntry, content: WidgetDefinition, today: string): ActivityEntry["detail"] {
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
        return { list: d.list, item: d.item, ...(name !== undefined && { itemName: name }), done: d.done, day: d.day, ...(d.undo === true && { undo: true }) };
      }
      case "value.set": {
        const kinds = ["count", "choice", "date"];
        if (typeof d.store !== "string" || typeof d.item !== "string" || typeof d.kind !== "string" || !kinds.includes(d.kind)) return {};
        if (typeof d.day !== "string" || !(d.value === null || typeof d.value === "string" || typeof d.value === "number")) return {};
        const source = content.dataSources.find((ds) => isStoreSource(ds) && ds.id === d.store);
        const item = source && isStoreSource(source) ? source.store.items.find((i) => i.id === d.item) : undefined;
        const label = item?.kind === "choice" && typeof d.value === "string" ? item.options.find((o) => o.id === d.value)?.label : undefined;
        return {
          store: d.store, item: d.item, ...(item && { itemName: item.name }), kind: d.kind, value: d.value,
          ...(label !== undefined && { optionLabel: label }), day: d.day,
          // From an undo (the value it put back).
          ...(d.undo === true && { undo: true }),
          // Whether `day` is the user's today when the list is read; date items have no day.
          ...(d.day !== "" && { today: d.day === today }),
        };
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
      const stores = content.dataSources.filter(isStoreSource).map((ds) => {
        // Values are read through the current items: removed items and values that don't fit don't count.
        const rows = db.listStoreValues(device.userId, definitionId, ds.id).filter((r) => {
          const item = ds.store.items.find((i) => i.id === r.item);
          return item !== undefined && readValue(item, r.value) !== undefined;
        });
        const days = rows.map((r) => r.day).filter((day) => day !== "").sort();
        return { id: ds.id, items: ds.store.items.length, entries: rows.length, ...(days[0] !== undefined && { since: days[0] }) };
      });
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
          ...(stores.length > 0 && { stores }),
        },
      };
    },

    /** Newest first. Events of a definition belong to its owner, so the ownership check is the user filter. */
    activity(device: DeviceRow, definitionId: string, limit: number): ActivityEntry[] {
      const { content } = owned(device, definitionId);
      const today = localDay(clock.now(), db.getUser(device.userId)!.timeZone);
      return db.listDefinitionEvents(definitionId, ACTIVITY_TYPES, limit).map((e) => {
        const detail = detailOf(e, content, today);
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
