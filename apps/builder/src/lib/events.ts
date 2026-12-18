// Event log types and the push → fetch latency pairing used by the Activity page.

export type EventType =
  | "event.received" | "snapshot.resolved" | "snapshot.unchanged" | "push.scheduled" | "push.sent"
  | "push.failed" | "snapshot.fetched" | "snapshot.not_modified" | "device.paired" | "device.revoked"
  | "definition.published" | "screen.opened";

export interface EventLogEntry {
  id: string | number;
  at: string;
  type: EventType | (string & {});
  deviceId?: string;
  definitionId?: string;
  family?: string;
  detail: Record<string, unknown>;
}

export interface PushLatency {
  /** id of the push.sent entry */
  pushId: EventLogEntry["id"];
  /** id of the snapshot.fetched entry that followed it */
  fetchId: EventLogEntry["id"];
  ms: number;
}

/**
 * For every push.sent, finds the first snapshot.fetched on the same device that happened at or after
 * it (and before the same device's next push.sent). Entries may come in any order; the API sends newest first.
 * Fetches more than `maxMs` later are ignored: they were not caused by that push.
 */
export function pairPushLatencies(events: readonly EventLogEntry[], maxMs = 10 * 60_000): PushLatency[] {
  const byDevice = new Map<string, EventLogEntry[]>();
  for (const e of events) {
    if (!e.deviceId || (e.type !== "push.sent" && e.type !== "snapshot.fetched")) continue;
    const list = byDevice.get(e.deviceId) ?? [];
    list.push(e);
    byDevice.set(e.deviceId, list);
  }
  const out: PushLatency[] = [];
  for (const list of byDevice.values()) {
    const sorted = list
      .map((e, i) => ({ e, t: new Date(e.at).getTime(), i }))
      .filter((x) => !Number.isNaN(x.t))
      // chronological; on equal timestamps a push precedes the fetch it caused
      .sort((a, b) => a.t - b.t || (a.e.type === b.e.type ? a.i - b.i : a.e.type === "push.sent" ? -1 : 1));
    for (let i = 0; i < sorted.length; i++) {
      const push = sorted[i]!;
      if (push.e.type !== "push.sent") continue;
      for (let j = i + 1; j < sorted.length; j++) {
        const next = sorted[j]!;
        if (next.e.type === "push.sent") break;
        const ms = next.t - push.t;
        if (ms <= maxMs) out.push({ pushId: push.e.id, fetchId: next.e.id, ms });
        break;
      }
    }
  }
  return out;
}
