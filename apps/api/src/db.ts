// Storage layer: every SQL statement of the API lives here behind small typed functions.
// The PoC uses node:sqlite; the MVP swaps this module for Postgres without touching callers.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { Family, Snapshot, WidgetDefinition } from "@widgfred/schema";
import type { EventLogEntry, EventType, User } from "./types.ts";

export const DEMO_USER: User = {
  id: "demo-user",
  name: "Demo User",
  locale: "en-US",
  timeZone: "Europe/Madrid",
  defaultHotel: "h_mirador",
};

const MIGRATION = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, locale TEXT NOT NULL,
  time_zone TEXT NOT NULL, default_hotel TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS definitions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  draft_json TEXT NOT NULL, draft_updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS definition_versions (
  definition_id TEXT NOT NULL, version INTEGER NOT NULL, json TEXT NOT NULL, published_at TEXT NOT NULL,
  PRIMARY KEY (definition_id, version)
);
CREATE TABLE IF NOT EXISTS pairing_codes (
  code_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT
);
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL, model TEXT NOT NULL,
  os_version TEXT NOT NULL, app_version TEXT NOT NULL, locale TEXT NOT NULL, time_zone TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE, paired_at TEXT NOT NULL, last_seen_at TEXT, revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS push_tokens (
  device_id TEXT NOT NULL, kind TEXT NOT NULL, token TEXT NOT NULL, environment TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY (device_id, kind)
);
CREATE TABLE IF NOT EXISTS instances (
  device_id TEXT NOT NULL, definition_id TEXT NOT NULL, family TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (device_id, definition_id, family)
);
CREATE INDEX IF NOT EXISTS instances_by_definition ON instances (definition_id);
CREATE TABLE IF NOT EXISTS snapshots (
  user_id TEXT NOT NULL, definition_id TEXT NOT NULL, version INTEGER NOT NULL, family TEXT NOT NULL,
  hash TEXT NOT NULL, json TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, definition_id, family)
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, type TEXT NOT NULL,
  device_id TEXT, definition_id TEXT, family TEXT, detail_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_by_device ON events (device_id, id);
CREATE INDEX IF NOT EXISTS events_by_definition ON events (definition_id, id);
CREATE TABLE IF NOT EXISTS checkins (
  user_id TEXT NOT NULL, definition_id TEXT NOT NULL, list TEXT NOT NULL, item TEXT NOT NULL, day TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, definition_id, list, item, day)
);
CREATE TABLE IF NOT EXISTS store_values (
  user_id TEXT NOT NULL, definition_id TEXT NOT NULL, store TEXT NOT NULL, item TEXT NOT NULL, day TEXT NOT NULL,
  value TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, definition_id, store, item, day)
);
CREATE INDEX IF NOT EXISTS store_values_by_definition ON store_values (definition_id);
CREATE TABLE IF NOT EXISTS store_requests (
  user_id TEXT NOT NULL, definition_id TEXT NOT NULL, request_id TEXT NOT NULL, store TEXT NOT NULL, item TEXT NOT NULL,
  created_at TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'value', "before" TEXT, "after" TEXT, day TEXT, undone_at TEXT,
  PRIMARY KEY (user_id, definition_id, request_id)
);
CREATE INDEX IF NOT EXISTS store_requests_by_definition ON store_requests (definition_id);
`;

/**
 * Columns `store_requests` gained after its first shape; a table created before them gets them on start-up.
 * (`before` and `after` are JSON text, `null` for none; SQL NULL in `after` means the request changed nothing.)
 */
const STORE_REQUEST_COLUMNS: [name: string, definition: string][] = [
  ["kind", "TEXT NOT NULL DEFAULT 'value'"],
  ["before", "TEXT"],
  ["after", "TEXT"],
  ["day", "TEXT"],
  ["undone_at", "TEXT"],
];

/** How long a request id is remembered (value, check and marker rows). */
export const STORE_REQUEST_TTL_MS = 24 * 3_600_000;

/** `value` and `check` rows are taps with a requestId; a `marker` row is left by an undo whose request was unknown. */
export type RequestKind = "value" | "check" | "marker";

/** One remembered request id. A check row keeps its list in `store`; a marker has `store` and `item` empty. */
export interface RequestRow {
  kind: RequestKind;
  store: string;
  item: string;
  createdAt: string;
  /** JSON text of what was there before (`null` for none); SQL NULL when nothing was recorded. */
  before: string | null;
  /** JSON text of what the request left (`null` for none); SQL NULL means it changed nothing. */
  after: string | null;
  /** The day the request wrote on (`""` for a date item); null for rows written before the column existed. */
  day: string | null;
  undoneAt: string | null;
}

export type PushKind = "widget" | "apns";
export type PushEnvironment = "sandbox" | "production";

export interface DefinitionRow { id: string; userId: string; draft: WidgetDefinition; draftUpdatedAt: string }
export interface PublishedRow { definitionId: string; userId: string; version: number; content: WidgetDefinition }
export interface NewDevice {
  id: string; userId: string; name: string; model: string; osVersion: string; appVersion: string;
  locale: string; timeZone: string; tokenHash: string; pairedAt: string;
}
export interface DeviceRow extends NewDevice { lastSeenAt: string | null; revokedAt: string | null }
export interface PushTokenRow { deviceId: string; kind: PushKind; token: string; environment: PushEnvironment }
export interface SnapshotRow { userId: string; definitionId: string; version: number; family: Family; hash: string; snapshot: Snapshot; updatedAt: string }
export interface NewEvent {
  at: string; type: EventType; deviceId?: string; definitionId?: string; family?: Family; detail?: Record<string, unknown>;
}

type Row = Record<string, any>;

export function openDb(path: string) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const sql = new DatabaseSync(path);
  if (path !== ":memory:") sql.exec("PRAGMA journal_mode = WAL");
  sql.exec(MIGRATION);
  const requestColumns = new Set((sql.prepare("PRAGMA table_info(store_requests)").all() as Row[]).map((c) => c.name as string));
  for (const [name, definition] of STORE_REQUEST_COLUMNS) {
    if (!requestColumns.has(name)) sql.exec(`ALTER TABLE store_requests ADD COLUMN "${name}" ${definition}`);
  }
  sql.prepare("INSERT OR IGNORE INTO users VALUES (?, ?, ?, ?, ?)")
    .run(DEMO_USER.id, DEMO_USER.name, DEMO_USER.locale, DEMO_USER.timeZone, DEMO_USER.defaultHotel);

  const all = (query: string, ...p: SQLInputValue[]) => sql.prepare(query).all(...p) as Row[];
  const get = (query: string, ...p: SQLInputValue[]) => sql.prepare(query).get(...p) as Row | undefined;
  const run = (query: string, ...p: SQLInputValue[]) => sql.prepare(query).run(...p);

  const toUser = (r: Row): User => ({ id: r.id, name: r.name, locale: r.locale, timeZone: r.time_zone, defaultHotel: r.default_hotel });
  const toDefinition = (r: Row): DefinitionRow => ({
    id: r.id, userId: r.user_id, draft: JSON.parse(r.draft_json), draftUpdatedAt: r.draft_updated_at,
  });
  const toPublished = (r: Row): PublishedRow => ({
    definitionId: r.definition_id, userId: r.user_id, version: r.version, content: JSON.parse(r.json),
  });
  const toDevice = (r: Row): DeviceRow => ({
    id: r.id, userId: r.user_id, name: r.name, model: r.model, osVersion: r.os_version, appVersion: r.app_version,
    locale: r.locale, timeZone: r.time_zone, tokenHash: r.token_hash, pairedAt: r.paired_at,
    lastSeenAt: r.last_seen_at, revokedAt: r.revoked_at,
  });
  const toSnapshot = (r: Row): SnapshotRow => ({
    userId: r.user_id, definitionId: r.definition_id, version: r.version, family: r.family, hash: r.hash,
    snapshot: JSON.parse(r.json), updatedAt: r.updated_at,
  });
  const toEvent = (r: Row): EventLogEntry => ({
    id: r.id, at: r.at, type: r.type,
    ...(r.device_id && { deviceId: r.device_id }),
    ...(r.definition_id && { definitionId: r.definition_id }),
    ...(r.family && { family: r.family }),
    detail: JSON.parse(r.detail_json),
  });

  /** Latest published version of each definition (optionally one definition / one user). */
  const LATEST_VERSION = `
    SELECT d.id AS definition_id, d.user_id, v.version, v.json
    FROM definitions d JOIN definition_versions v
      ON v.definition_id = d.id AND v.version = (SELECT MAX(version) FROM definition_versions WHERE definition_id = d.id)`;

  return {
    close: () => sql.close(),

    // --- users
    getUser: (id: string): User | undefined => {
      const r = get("SELECT * FROM users WHERE id = ?", id);
      return r && toUser(r);
    },
    listUsers: (): User[] => all("SELECT * FROM users").map(toUser),
    insertUser(u: User): void {
      run("INSERT OR IGNORE INTO users VALUES (?, ?, ?, ?, ?)", u.id, u.name, u.locale, u.timeZone, u.defaultHotel);
    },

    // --- definitions (drafts)
    insertDefinition(userId: string, draft: WidgetDefinition, at: string): void {
      run("INSERT INTO definitions VALUES (?, ?, ?, ?)", draft.id, userId, JSON.stringify(draft), at);
    },
    updateDraft(id: string, draft: WidgetDefinition, at: string): void {
      run("UPDATE definitions SET draft_json = ?, draft_updated_at = ? WHERE id = ?", JSON.stringify(draft), at, id);
    },
    getDefinition(id: string): DefinitionRow | undefined {
      const r = get("SELECT * FROM definitions WHERE id = ?", id);
      return r && toDefinition(r);
    },
    listDefinitions: (userId: string): DefinitionRow[] =>
      all("SELECT * FROM definitions WHERE user_id = ? ORDER BY draft_updated_at DESC", userId).map(toDefinition),
    deleteDefinition(id: string): void {
      for (const table of ["definition_versions", "snapshots", "instances", "checkins", "store_values", "store_requests"]) {
        run(`DELETE FROM ${table} WHERE definition_id = ?`, id);
      }
      run("DELETE FROM definitions WHERE id = ?", id);
    },

    // --- published versions (immutable)
    insertVersion(definitionId: string, version: number, content: WidgetDefinition, at: string): void {
      run("INSERT INTO definition_versions VALUES (?, ?, ?, ?)", definitionId, version, JSON.stringify(content), at);
    },
    latestVersion: (definitionId: string): number | null =>
      (get("SELECT MAX(version) AS v FROM definition_versions WHERE definition_id = ?", definitionId)?.v as number | null) ?? null,
    getVersion(definitionId: string, version: number): WidgetDefinition | undefined {
      const r = get("SELECT json FROM definition_versions WHERE definition_id = ? AND version = ?", definitionId, version);
      return r && JSON.parse(r.json);
    },
    listVersions: (definitionId: string): { version: number; publishedAt: string }[] =>
      all("SELECT version, published_at FROM definition_versions WHERE definition_id = ? ORDER BY version DESC", definitionId)
        .map((r) => ({ version: r.version, publishedAt: r.published_at })),
    /** ISO time version `version` of a definition was published. */
    publishedAt: (definitionId: string, version: number): string | undefined =>
      get("SELECT published_at FROM definition_versions WHERE definition_id = ? AND version = ?", definitionId, version)?.published_at,
    getPublished(definitionId: string): PublishedRow | undefined {
      const r = get(`${LATEST_VERSION} WHERE d.id = ?`, definitionId);
      return r && toPublished(r);
    },
    listPublished: (userId?: string): PublishedRow[] =>
      (userId ? all(`${LATEST_VERSION} WHERE d.user_id = ?`, userId) : all(LATEST_VERSION)).map(toPublished),

    // --- pairing codes (only hashes are stored)
    insertPairingCode(codeHash: string, userId: string, expiresAt: string): void {
      run("INSERT INTO pairing_codes (code_hash, user_id, expires_at) VALUES (?, ?, ?)", codeHash, userId, expiresAt);
    },
    /** Atomically marks an unused, unexpired code as used. Returns its user, or undefined if it can't be redeemed. */
    consumePairingCode(codeHash: string, nowIso: string): string | undefined {
      const r = get(
        "UPDATE pairing_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING user_id",
        nowIso, codeHash, nowIso,
      );
      return r?.user_id;
    },

    // --- devices
    insertDevice(d: NewDevice): void {
      run(
        "INSERT INTO devices (id, user_id, name, model, os_version, app_version, locale, time_zone, token_hash, paired_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        d.id, d.userId, d.name, d.model, d.osVersion, d.appVersion, d.locale, d.timeZone, d.tokenHash, d.pairedAt,
      );
    },
    findActiveDeviceByTokenHash(tokenHash: string): DeviceRow | undefined {
      const r = get("SELECT * FROM devices WHERE token_hash = ? AND revoked_at IS NULL", tokenHash);
      return r && toDevice(r);
    },
    getActiveDevice(id: string): DeviceRow | undefined {
      const r = get("SELECT * FROM devices WHERE id = ? AND revoked_at IS NULL", id);
      return r && toDevice(r);
    },
    listActiveDevices: (userId: string): DeviceRow[] =>
      all("SELECT * FROM devices WHERE user_id = ? AND revoked_at IS NULL ORDER BY paired_at DESC", userId).map(toDevice),
    touchDevice(id: string, at: string): void {
      run("UPDATE devices SET last_seen_at = ? WHERE id = ?", at, id);
    },
    /** Revokes the credential and removes everything that would make us push to the device. */
    revokeDevice(id: string, at: string): void {
      run("UPDATE devices SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL", at, id);
      run("DELETE FROM push_tokens WHERE device_id = ?", id);
      run("DELETE FROM instances WHERE device_id = ?", id);
    },

    // --- push tokens
    upsertPushToken(t: PushTokenRow, at: string): void {
      run(
        `INSERT INTO push_tokens (device_id, kind, token, environment, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (device_id, kind) DO UPDATE SET token = excluded.token, environment = excluded.environment, updated_at = excluded.updated_at`,
        t.deviceId, t.kind, t.token, t.environment, at,
      );
    },
    listPushTokens: (deviceId: string): PushTokenRow[] =>
      all("SELECT * FROM push_tokens WHERE device_id = ?", deviceId)
        .map((r) => ({ deviceId: r.device_id, kind: r.kind, token: r.token, environment: r.environment })),
    deletePushToken(deviceId: string, kind: PushKind): void {
      run("DELETE FROM push_tokens WHERE device_id = ? AND kind = ?", deviceId, kind);
    },

    // --- instances: (device, definition, family) is what WidgetKit gives us
    upsertInstance(deviceId: string, definitionId: string, family: Family, at: string): void {
      run("INSERT OR IGNORE INTO instances VALUES (?, ?, ?, ?)", deviceId, definitionId, family, at);
    },
    listInstancesOfDefinition: (definitionId: string, userId: string): { deviceId: string; family: Family }[] =>
      all(
        `SELECT i.device_id, i.family FROM instances i JOIN devices d ON d.id = i.device_id
         WHERE i.definition_id = ? AND d.user_id = ? AND d.revoked_at IS NULL`,
        definitionId, userId,
      ).map((r) => ({ deviceId: r.device_id, family: r.family })),

    // --- snapshots: latest per (user, definition, family), shared by the user's devices
    getSnapshot(userId: string, definitionId: string, family: Family): SnapshotRow | undefined {
      const r = get("SELECT * FROM snapshots WHERE user_id = ? AND definition_id = ? AND family = ?", userId, definitionId, family);
      return r && toSnapshot(r);
    },
    putSnapshot(userId: string, snapshot: Snapshot, at: string): void {
      run(
        `INSERT INTO snapshots (user_id, definition_id, version, family, hash, json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, definition_id, family)
         DO UPDATE SET version = excluded.version, hash = excluded.hash, json = excluded.json, updated_at = excluded.updated_at`,
        userId, snapshot.definitionId, snapshot.version, snapshot.family, snapshot.hash, JSON.stringify(snapshot), at,
      );
    },
    /** Drops a family's stored snapshot (e.g. the new version no longer defines it). */
    deleteSnapshot(userId: string, definitionId: string, family: Family): void {
      run("DELETE FROM snapshots WHERE user_id = ? AND definition_id = ? AND family = ?", userId, definitionId, family);
    },

    // --- check-ins: one row per (user, definition, list, item, day) that is done; `day` is the user's local date
    /** Idempotent: a second call for the same day keeps the first row. True when a row was added. */
    setCheckin(userId: string, definitionId: string, list: string, item: string, day: string, at: string): boolean {
      return Number(run(
        "INSERT OR IGNORE INTO checkins (user_id, definition_id, list, item, day, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        userId, definitionId, list, item, day, at,
      ).changes) > 0;
    },
    /** True when a row was removed. */
    clearCheckin(userId: string, definitionId: string, list: string, item: string, day: string): boolean {
      return Number(run("DELETE FROM checkins WHERE user_id = ? AND definition_id = ? AND list = ? AND item = ? AND day = ?", userId, definitionId, list, item, day).changes) > 0;
    },
    /** Done days of a list, oldest first per item. `from`/`to` (inclusive `YYYY-MM-DD`) bound the range; none gives the full history (streaks). */
    listCheckins: (
      userId: string, definitionId: string, list: string, range: { from?: string; to?: string } = {},
    ): { item: string; day: string }[] =>
      all(
        `SELECT item, day FROM checkins WHERE user_id = ? AND definition_id = ? AND list = ?
           AND (? IS NULL OR day >= ?) AND (? IS NULL OR day <= ?) ORDER BY item, day`,
        userId, definitionId, list, range.from ?? null, range.from ?? null, range.to ?? null, range.to ?? null,
      ).map((r) => ({ item: r.item, day: r.day })),

    /** How many check-ins the user has stored for a list, and the oldest day (`since`). */
    checkinStats(userId: string, definitionId: string, list: string): { count: number; since?: string } {
      const r = get(
        "SELECT COUNT(*) AS n, MIN(day) AS since FROM checkins WHERE user_id = ? AND definition_id = ? AND list = ?",
        userId, definitionId, list,
      )!;
      return { count: r.n, ...(r.since !== null && { since: r.since as string }) };
    },

    // --- built-in values: one row per (user, definition, store, item, day); `day` is the user's local date, "" for date items
    getStoreValue(userId: string, definitionId: string, store: string, item: string, day: string): string | undefined {
      return get(
        "SELECT value FROM store_values WHERE user_id = ? AND definition_id = ? AND store = ? AND item = ? AND day = ?",
        userId, definitionId, store, item, day,
      )?.value;
    },
    putStoreValue(userId: string, definitionId: string, store: string, item: string, day: string, value: string, at: string): void {
      run(
        `INSERT INTO store_values (user_id, definition_id, store, item, day, value, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, definition_id, store, item, day) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        userId, definitionId, store, item, day, value, at,
      );
    },
    /** True when a row was removed. */
    deleteStoreValue(userId: string, definitionId: string, store: string, item: string, day: string): boolean {
      return Number(run(
        "DELETE FROM store_values WHERE user_id = ? AND definition_id = ? AND store = ? AND item = ? AND day = ?",
        userId, definitionId, store, item, day,
      ).changes) > 0;
    },
    /** Every stored value of a store, by item then day (the resolver bounds the history itself). */
    listStoreValues: (userId: string, definitionId: string, store: string): { item: string; day: string; value: string }[] =>
      all(
        "SELECT item, day, value FROM store_values WHERE user_id = ? AND definition_id = ? AND store = ? ORDER BY item, day",
        userId, definitionId, store,
      ).map((r) => ({ item: r.item, day: r.day, value: r.value })),

    /** What a request id was recorded with, while it is younger than 24 h (`nowIso` is the clock's now). */
    getRequest(userId: string, definitionId: string, requestId: string, nowIso: string): RequestRow | undefined {
      const cutoff = new Date(Date.parse(nowIso) - STORE_REQUEST_TTL_MS).toISOString();
      const r = get(
        "SELECT * FROM store_requests WHERE user_id = ? AND definition_id = ? AND request_id = ? AND created_at > ?",
        userId, definitionId, requestId, cutoff,
      );
      return r && {
        kind: r.kind, store: r.store, item: r.item, createdAt: r.created_at,
        before: r.before, after: r.after, day: r.day, undoneAt: r.undone_at,
      };
    },
    /** Records the id (replacing an expired one) and prunes every id older than 24 h. */
    putRequest(
      userId: string, definitionId: string, requestId: string,
      r: { kind: RequestKind; store: string; item: string; before?: string; after?: string; day?: string; undoneAt?: string },
      at: string,
    ): void {
      run("DELETE FROM store_requests WHERE created_at <= ?", new Date(Date.parse(at) - STORE_REQUEST_TTL_MS).toISOString());
      run(
        `INSERT INTO store_requests (user_id, definition_id, request_id, store, item, created_at, kind, "before", "after", day, undone_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, definition_id, request_id) DO UPDATE SET store = excluded.store, item = excluded.item,
           created_at = excluded.created_at, kind = excluded.kind, "before" = excluded."before", "after" = excluded."after",
           day = excluded.day, undone_at = excluded.undone_at`,
        userId, definitionId, requestId, r.store, r.item, at, r.kind, r.before ?? null, r.after ?? null, r.day ?? null, r.undoneAt ?? null,
      );
    },
    /** Marker rows of a (user, definition) younger than 24 h. */
    countMarkers(userId: string, definitionId: string, nowIso: string): number {
      const cutoff = new Date(Date.parse(nowIso) - STORE_REQUEST_TTL_MS).toISOString();
      return Number(get(
        "SELECT COUNT(*) AS n FROM store_requests WHERE user_id = ? AND definition_id = ? AND kind = 'marker' AND created_at > ?",
        userId, definitionId, cutoff,
      )?.n ?? 0);
    },
    /** Records that the request was undone, so a second undo is a no-op. */
    markRequestUndone(userId: string, definitionId: string, requestId: string, at: string): void {
      run(
        "UPDATE store_requests SET undone_at = ? WHERE user_id = ? AND definition_id = ? AND request_id = ?",
        at, userId, definitionId, requestId,
      );
    },
    countStoreRequests: (userId: string, definitionId: string): number =>
      get("SELECT COUNT(*) AS n FROM store_requests WHERE user_id = ? AND definition_id = ?", userId, definitionId)!.n as number,

    // --- event log
    insertEvent(e: NewEvent): void {
      run(
        "INSERT INTO events (at, type, device_id, definition_id, family, detail_json) VALUES (?, ?, ?, ?, ?, ?)",
        e.at, e.type, e.deviceId ?? null, e.definitionId ?? null, e.family ?? null, JSON.stringify(e.detail ?? {}),
      );
    },
    listEvents: (opts: { deviceId?: string; limit: number }): EventLogEntry[] =>
      all(
        "SELECT * FROM events WHERE (? IS NULL OR device_id = ?) ORDER BY id DESC LIMIT ?",
        opts.deviceId ?? null, opts.deviceId ?? null, opts.limit,
      ).map(toEvent),
    /** Events of one definition of the given types, newest first. */
    listDefinitionEvents: (definitionId: string, types: EventType[], limit: number): EventLogEntry[] =>
      all(
        `SELECT * FROM events WHERE definition_id = ? AND type IN (${types.map(() => "?").join(", ")}) ORDER BY id DESC LIMIT ?`,
        definitionId, ...types, limit,
      ).map(toEvent),
    pushStats(deviceId: string): { sent: number; failed: number; lastSentAt: string | null } {
      const r = get(
        `SELECT COALESCE(SUM(type = 'push.sent'), 0) AS sent, COALESCE(SUM(type = 'push.failed'), 0) AS failed,
                MAX(CASE WHEN type = 'push.sent' THEN at END) AS last_sent_at
         FROM events WHERE device_id = ?`,
        deviceId,
      )!;
      return { sent: r.sent, failed: r.failed, lastSentAt: r.last_sent_at };
    },
  };
}

export type Db = ReturnType<typeof openDb>;
