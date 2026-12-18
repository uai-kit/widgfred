import type { Config } from "../config.ts";
import type { Db } from "../db.ts";
import { createEventLog } from "../events.ts";
import { createPushDispatcher, createPushTransport, type PushTransport } from "../push/index.ts";
import { createResolver } from "../resolver/index.ts";
import { createSources } from "../sources/index.ts";
import type { Clock } from "../types.ts";
import { createDefinitionService } from "./definitions.ts";
import { createDeviceService } from "./devices.ts";
import { createPipeline } from "./pipeline.ts";
import { createSnapshotService } from "./snapshots.ts";

export interface ServiceDeps {
  config: Config;
  db: Db;
  clock: Clock;
  /** How data sources and the demo proxy reach the web app. */
  fetch: typeof fetch;
  transport?: PushTransport;
}

/** Wires the modules together. Nothing here holds logic; see each module for what it does. */
export function createServices(deps: ServiceDeps) {
  const { config, db, clock } = deps;
  const events = createEventLog(db, clock);
  const sources = createSources({
    webAppUrl: config.webAppUrl, serviceToken: config.serviceToken, fetch: deps.fetch, timeoutMs: config.sourceTimeoutMs, clock,
  });
  const resolver = createResolver({ sources, clock });
  const dispatcher = createPushDispatcher({
    db, events, clock,
    transport: deps.transport ?? createPushTransport(config, clock),
    minIntervalMs: config.pushMinIntervalSeconds * 1000,
  });
  const snapshots = createSnapshotService({ db, resolver, events, clock });
  const pipeline = createPipeline({ db, events, resolver, sources, snapshots, dispatcher });
  const definitions = createDefinitionService({ db, events, clock, resolver, snapshots, pipeline });
  const devices = createDeviceService({ db, events, clock, config });
  return { config, db, clock, fetch: deps.fetch, events, sources, resolver, snapshots, pipeline, definitions, devices };
}

export type Services = ReturnType<typeof createServices>;
