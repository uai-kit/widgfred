import type { Db } from "../db.ts";
import type { EventLog } from "../events.ts";
import type { Clock } from "../types.ts";
import type { PushTransport } from "./transport.ts";

/** APNs reasons that mean the token will never work again. */
const DEAD_TOKEN_REASONS = ["Unregistered", "BadDeviceToken"];

export interface PushCause {
  definitionId: string;
  reason: "snapshot.changed" | "definition.published";
}

interface DeviceState {
  cancel?: () => void;
  lastSentAt?: number;
}

/**
 * Per-device debounce. iOS budgets widget reloads, so a device gets at most one push per
 * `minIntervalMs`: the first change goes out right away, later changes inside the window share a
 * single trailing push. The latest state always wins because the device fetches the newest
 * snapshot when the push arrives, so nothing needs to be queued per change.
 *
 * (MVP: the same idea as a Graphile Worker job with a `job_key` and `run_at`, which survives restarts.)
 */
export function createPushDispatcher(
  deps: { db: Db; events: EventLog; transport: PushTransport; clock: Clock; minIntervalMs: number },
) {
  const { db, events, transport, clock, minIntervalMs } = deps;
  const devices = new Map<string, DeviceState>();

  async function deliver(deviceId: string): Promise<void> {
    if (!db.getActiveDevice(deviceId)) return; // revoked while the timer was pending
    const tokens = db.listPushTokens(deviceId);
    // iOS 26+ registers a widget token: one push reloads the widgets. Without one, fall back to the silent push.
    const target = tokens.find((t) => t.kind === "widget") ?? tokens.find((t) => t.kind === "apns");
    if (!target) {
      events.record("push.failed", { deviceId, detail: { reason: "no_push_token" } });
      return;
    }
    const detail = { kind: target.kind, transport: transport.name, environment: target.environment };
    const result = await transport.send(target);
    if (result.ok) {
      events.record("push.sent", { deviceId, detail: { ...detail, status: result.status, apnsId: result.apnsId } });
      return;
    }
    events.record("push.failed", { deviceId, detail: { ...detail, status: result.status, reason: result.reason } });
    if (DEAD_TOKEN_REASONS.includes(result.reason)) db.deletePushToken(deviceId, target.kind);
  }

  async function fire(deviceId: string, state: DeviceState): Promise<void> {
    state.cancel = undefined;
    state.lastSentAt = clock.now();
    try {
      await deliver(deviceId);
    } catch (err) {
      events.record("push.failed", { deviceId, detail: { reason: (err as Error).message } });
    }
  }

  return {
    schedule(deviceId: string, cause: PushCause): void {
      let state = devices.get(deviceId);
      if (!state) devices.set(deviceId, (state = {}));
      const coalesced = state.cancel !== undefined;
      let delayMs = 0;
      if (!coalesced) {
        delayMs = state.lastSentAt === undefined ? 0 : Math.max(0, state.lastSentAt + minIntervalMs - clock.now());
        const current = state;
        state.cancel = clock.setTimeout(() => void fire(deviceId, current), delayMs);
      }
      events.record("push.scheduled", {
        deviceId,
        definitionId: cause.definitionId,
        detail: { reason: cause.reason, coalesced, ...(!coalesced && { delayMs }) },
      });
    },
  };
}

export type PushDispatcher = ReturnType<typeof createPushDispatcher>;
