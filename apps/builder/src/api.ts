// Typed client for the builder endpoints in docs/api.md. All URLs are relative: Vite proxies /v1 to the API.
import type { Family, HttpRequest, ScreenSnapshot, Snapshot, ValidationIssue, WidgetDefinition } from "@widgfred/schema";
import type { EventLogEntry } from "./lib/events.ts";

export type { EventLogEntry } from "./lib/events.ts";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly issues?: ValidationIssue[];
  constructor(status: number, code: string, message: string, issues?: ValidationIssue[]) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.issues = issues;
  }
}

export interface SourceInfo {
  ref: string;
  title: string;
  description: string;
  /** JSON Schema of the source output */
  schema: unknown;
  sample: unknown;
}

/** A server-side secret a web API source may reference as `{{ secrets.NAME }}`. Never carries the value. */
export interface SecretInfo {
  name: string;
  /** Hosts the secret may be sent to. */
  hosts: string[];
}

export type SourceTestResult =
  | {
      ok: true;
      status: number;
      durationMs: number;
      /** Parsed response, redacted. */
      body: unknown;
      bytes: number;
      /** Result after `transform`. */
      output: unknown;
      issues: ValidationIssue[];
    }
  | { ok: false; issues: ValidationIssue[] };

export interface DefinitionSummary {
  id: string;
  name: string;
  description?: string;
  draftUpdatedAt: string;
  publishedVersion: number | null;
  families: Family[];
}

export interface DefinitionDetail {
  draft: WidgetDefinition;
  publishedVersion: number | null;
}

export interface DefinitionVersion { version: number; publishedAt: string }

export interface PublishResult { version: number; issues: ValidationIssue[] }

export interface PreviewResponse {
  snapshots: Partial<Record<Family, Snapshot>>;
  /** Resolved screens by id (with `screenParams`, else the params of the first `open` that targets them). */
  screens?: Record<string, ScreenSnapshot>;
  issues: ValidationIssue[];
  scope: Record<string, unknown>;
}

export interface PairingCode { code: string; expiresAt: string; pairUrl: string }

export interface DeviceInfo {
  id: string;
  name: string;
  model: string;
  osVersion: string;
  appVersion: string;
  pairedAt: string;
  lastSeenAt: string | null;
  tokens: { widget: boolean; apns: boolean };
  push: { sent: number; failed: number; lastSentAt: string | null };
}

export type ScreenParams = Record<string, Record<string, string | number | boolean>>;

export type NewDefinition = { templateId: string } | Omit<WidgetDefinition, "id"> | Record<string, never>;

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiError(0, "unreachable", "Cannot reach the API. Is it running on http://localhost:8787?");
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  if (!res.ok) {
    const err = (json ?? {}) as { error?: string; message?: string; issues?: ValidationIssue[] };
    // A dead upstream behind the dev proxy answers 500/502/504 with an empty or HTML body.
    const message =
      err.message ??
      (res.status >= 500 && !json ? "The API did not answer. Is it running on http://localhost:8787?" : `Request failed (${res.status})`);
    throw new ApiError(res.status, err.error ?? "error", message, err.issues);
  }
  return json as T;
}

const enc = encodeURIComponent;

export const api = {
  sources: () => request<SourceInfo[]>("GET", "/v1/builder/sources"),
  secrets: () => request<SecretInfo[]>("GET", "/v1/builder/secrets"),
  /** Makes the request on the server. Rejects with ApiError(400) when `http` fails the schema. */
  testSource: (body: { id?: string; http: HttpRequest }, signal?: AbortSignal) =>
    request<SourceTestResult>("POST", "/v1/builder/sources/test", body, signal),
  templates: () => request<WidgetDefinition[]>("GET", "/v1/builder/templates"),

  listDefinitions: () => request<DefinitionSummary[]>("GET", "/v1/builder/definitions"),
  createDefinition: (body: NewDefinition) => request<WidgetDefinition>("POST", "/v1/builder/definitions", body),
  getDefinition: (id: string) => request<DefinitionDetail>("GET", `/v1/builder/definitions/${enc(id)}`),
  saveDefinition: (id: string, def: WidgetDefinition) =>
    request<WidgetDefinition>("PUT", `/v1/builder/definitions/${enc(id)}`, def),
  deleteDefinition: (id: string) => request<void>("DELETE", `/v1/builder/definitions/${enc(id)}`),
  /** Rejects with ApiError(422) carrying `issues` when the definition has errors. */
  publish: (id: string) => request<PublishResult>("POST", `/v1/builder/definitions/${enc(id)}/publish`),
  versions: (id: string) => request<DefinitionVersion[]>("GET", `/v1/builder/definitions/${enc(id)}/versions`),
  rollback: (id: string, version: number) =>
    request<{ version: number }>("POST", `/v1/builder/definitions/${enc(id)}/rollback`, { version }),

  preview: (
    definition: WidgetDefinition,
    data: "sample" | "live",
    signal?: AbortSignal,
    screenParams?: ScreenParams,
  ) => request<PreviewResponse>("POST", "/v1/builder/preview", screenParams && Object.keys(screenParams).length > 0 ? { definition, data, screenParams } : { definition, data }, signal),

  createPairingCode: () => request<PairingCode>("POST", "/v1/builder/pairing-codes"),
  devices: (signal?: AbortSignal) => request<DeviceInfo[]>("GET", "/v1/builder/devices", undefined, signal),
  deleteDevice: (id: string) => request<void>("DELETE", `/v1/builder/devices/${enc(id)}`),

  events: (opts: { deviceId?: string; limit?: number } = {}, signal?: AbortSignal) => {
    const q = new URLSearchParams();
    if (opts.deviceId) q.set("deviceId", opts.deviceId);
    q.set("limit", String(opts.limit ?? 100));
    return request<EventLogEntry[]>("GET", `/v1/builder/events?${q}`, undefined, signal);
  },
  createBooking: (guest?: string) =>
    request<{ booking: Record<string, unknown> }>("POST", "/v1/builder/demo/bookings", guest ? { guest } : {}),
  createNews: (title?: string) =>
    request<{ story: Record<string, unknown> }>("POST", "/v1/builder/demo/news", title ? { title } : {}),
};
