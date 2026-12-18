import type { Config } from "../config.ts";
import type { Clock } from "../types.ts";
import { createApnsTransport } from "./apns.ts";
import { logTransport, type PushTransport } from "./transport.ts";

/** APNs when all APNS_* variables are set, otherwise the log transport. */
export function createPushTransport(config: Config, clock: Clock): PushTransport {
  return config.apns ? createApnsTransport(config.apns, clock) : logTransport;
}

export type { PushTransport } from "./transport.ts";
export { createPushDispatcher, type PushCause, type PushDispatcher } from "./dispatcher.ts";
