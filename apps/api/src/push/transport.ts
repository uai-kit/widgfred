import type { PushEnvironment, PushKind } from "../db.ts";

export interface PushRequest {
  kind: PushKind;
  token: string;
  environment: PushEnvironment;
}

export type PushResult =
  | { ok: true; status: number; apnsId?: string }
  | { ok: false; status: number; reason: string };

/** Delivers one push. `log` records instead of calling Apple, so the pipeline demos without an Apple account. */
export interface PushTransport {
  name: "apns" | "log";
  send(req: PushRequest): Promise<PushResult>;
}

export const logTransport: PushTransport = {
  name: "log",
  send: async () => ({ ok: true, status: 200 }),
};
