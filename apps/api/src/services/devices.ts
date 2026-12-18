import { createHash, randomBytes, randomInt } from "node:crypto";
import type { Config } from "../config.ts";
import type { Db, DeviceRow } from "../db.ts";
import type { EventLog } from "../events.ts";
import { HttpError, notFound } from "../http.ts";
import { iso, type Clock } from "../types.ts";

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no I, L, O, 0, 1: easy to read out loud
const CODE_LENGTH = 8;
const CODE_TTL_MS = 5 * 60_000;

export const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

/** Codes are typed by hand, so tolerate case, spaces and dashes. */
const normalizeCode = (code: string): string => code.toUpperCase().replace(/[\s-]/g, "");

export interface PairRequest {
  code: string;
  name: string;
  model: string;
  osVersion: string;
  appVersion: string;
  locale: string;
  timeZone: string;
}

export function createDeviceService(deps: { db: Db; events: EventLog; clock: Clock; config: Config }) {
  const { db, events, clock, config } = deps;

  function revoke(deviceId: string, by: "builder" | "device"): void {
    db.revokeDevice(deviceId, iso(clock.now()));
    events.record("device.revoked", { deviceId, detail: { by } });
  }

  return {
    createPairingCode(userId: string) {
      const code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
      const expiresAt = iso(clock.now() + CODE_TTL_MS);
      // Only the hash is stored: a database leak must not yield usable codes.
      db.insertPairingCode(sha256(code), userId, expiresAt);
      return { code, expiresAt, pairUrl: `widgfred://pair?code=${code}&api=${encodeURIComponent(config.publicApiUrl)}` };
    },

    pair(req: PairRequest): { deviceId: string; token: string } {
      const userId = db.consumePairingCode(sha256(normalizeCode(req.code)), iso(clock.now()));
      if (!userId) throw new HttpError(400, "invalid_code", "unknown, used or expired pairing code");
      const deviceId = `dev_${randomBytes(6).toString("hex")}`;
      const token = randomBytes(32).toString("base64url");
      db.insertDevice({
        id: deviceId, userId, name: req.name, model: req.model, osVersion: req.osVersion, appVersion: req.appVersion,
        locale: req.locale, timeZone: req.timeZone, tokenHash: sha256(token), pairedAt: iso(clock.now()),
      });
      events.record("device.paired", { deviceId, detail: { name: req.name, model: req.model } });
      return { deviceId, token };
    },

    /** Bearer token → device, or undefined when unknown or revoked. */
    authenticate(token: string): DeviceRow | undefined {
      const device = db.findActiveDeviceByTokenHash(sha256(token));
      if (device) db.touchDevice(device.id, iso(clock.now()));
      return device;
    },

    revokeByBuilder(userId: string, deviceId: string): void {
      const device = db.getActiveDevice(deviceId);
      if (!device || device.userId !== userId) throw notFound("device");
      revoke(deviceId, "builder");
    },

    revokeByDevice: (deviceId: string): void => revoke(deviceId, "device"),

    listForBuilder(userId: string) {
      return db.listActiveDevices(userId).map((d) => {
        const tokens = db.listPushTokens(d.id);
        return {
          id: d.id, name: d.name, model: d.model, osVersion: d.osVersion, appVersion: d.appVersion,
          pairedAt: d.pairedAt, lastSeenAt: d.lastSeenAt,
          tokens: { widget: tokens.some((t) => t.kind === "widget"), apns: tokens.some((t) => t.kind === "apns") },
          push: db.pushStats(d.id),
        };
      });
    },
  };
}

export type DeviceService = ReturnType<typeof createDeviceService>;
