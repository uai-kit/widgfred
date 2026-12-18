# widgfred PoC — API contract

This is the contract between the builder, the API and the iOS app. Shapes come from `packages/schema/src/types.ts`
(`WidgetDefinition`, `Snapshot`, `ValidationIssue`). All bodies are JSON. Base URL defaults to `http://localhost:8787`.

Errors always look like `{ "error": "<code>", "message": "<human text>", "issues"?: ValidationIssue[] }`.

## Auth (PoC simplifications)

| Caller | Auth | Notes |
|---|---|---|
| Builder (`/v1/builder/*`) | none; acts as the single demo user `demo-user` | A real build uses the web app's SSO |
| Device (`/v1/device/*`) | `Authorization: Bearer <deviceToken>` | Random 32-byte token, stored as sha256. Revoked or unknown → `401 {"error":"revoked"}`; the app then wipes its cache and returns to pairing |
| Web app webhooks (`/v1/events`) | `X-Widgfred-Signature: sha256=<hex HMAC-SHA256 of the raw body with WEBHOOK_SECRET>` | Bad signature → 401 |
| Resolver → web app | `Authorization: Bearer <SERVICE_TOKEN>` and `X-Acting-User: <userId>` | The "acting user" pattern from the plan; the mock web app enforces both |

## Builder endpoints

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/v1/builder/sources` | | `[{ ref, title, description, schema (JSON Schema of the output), sample }]` |
| GET | `/v1/builder/templates` | | `WidgetDefinition[]` |
| GET | `/v1/builder/definitions` | | `[{ id, name, description, draftUpdatedAt, publishedVersion \| null, families: Family[] }]` |
| POST | `/v1/builder/definitions` | `{ templateId? }` or a full `WidgetDefinition` without `id` | `201 WidgetDefinition` (a new draft; server assigns `id` = `wd_<random>`) |
| GET | `/v1/builder/definitions/:id` | | `{ draft: WidgetDefinition, publishedVersion: number \| null }` |
| PUT | `/v1/builder/definitions/:id` | `WidgetDefinition` | `200 WidgetDefinition` (saves the draft; schema-checked, `400` with issues if invalid) |
| DELETE | `/v1/builder/definitions/:id` | | `204` |
| POST | `/v1/builder/definitions/:id/publish` | | `200 { version, issues }` or `422 { error:"invalid", issues }` when any issue has `level:"error"` |
| GET | `/v1/builder/definitions/:id/versions` | | `[{ version, publishedAt }]` newest first |
| POST | `/v1/builder/definitions/:id/rollback` | `{ version }` | `200 { version }` (republishes that version's content as a new version) |
| POST | `/v1/builder/preview` | `{ definition: WidgetDefinition, data?: "sample" \| "live" }` | `200 { snapshots: Partial<Record<Family, Snapshot>>, issues: ValidationIssue[], scope: object }` — `scope` is the binding context used (for autocomplete) |
| POST | `/v1/builder/pairing-codes` | | `201 { code, expiresAt, pairUrl }` — `code` is 8 chars from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`, single use, TTL 5 min; `pairUrl` = `widgfred://pair?code=<code>&api=<PUBLIC_API_URL url-encoded>` |
| GET | `/v1/builder/devices` | | `[{ id, name, model, osVersion, appVersion, pairedAt, lastSeenAt, tokens: { widget: boolean, apns: boolean }, push: { sent, failed, lastSentAt } }]` |
| DELETE | `/v1/builder/devices/:id` | | `204` (revokes credential, deletes tokens) |
| GET | `/v1/builder/events?deviceId=&limit=100` | | `EventLogEntry[]` newest first (see below) |
| POST | `/v1/builder/demo/bookings` | `{ guest?: string }` | `201 { booking }` — creates a booking in the mock web app, which then sends the signed webhook |

## Device endpoints

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/v1/device/pair` (no auth) | `{ code, name, model, osVersion, appVersion, locale, timeZone }` | `201 { deviceId, token }` · `400 {"error":"invalid_code"}` for unknown, used or expired codes |
| GET | `/v1/device/me` | | `{ deviceId, userId, name, pairedAt }` |
| POST | `/v1/device/tokens` | `{ kind: "widget" \| "apns", token: "<hex>", environment: "sandbox" \| "production" }` | `204` (upsert per device+kind) |
| DELETE | `/v1/device` | | `204` (unpair from the device side) |
| GET | `/v1/device/definitions` | | `[{ id, name, description, version, families: Family[] }]` — published only, for the widget's `AppEntity` query |
| POST | `/v1/device/instances` | `{ definitionId, family }` | `204` — idempotent upsert of `(deviceId, definitionId, family)`; this is the subscription the push fan-out uses |
| GET | `/v1/device/snapshots/:definitionId?family=systemSmall` | headers: `If-None-Match` | `200 Snapshot` with `ETag: "<hash>"`, or `304`. Also registers the instance implicitly. `404 {"error":"not_found"}` if unpublished or the family isn't defined |

Snapshots are resolved per **(user, definition, version, family)** and shared by all of that user's devices.
WidgetKit has no ID for each placed widget, so an "instance" is `(deviceId, definitionId, family)`.

## Webhook ingest

`POST /v1/events`, signed as above:
```json
{ "type": "booking.created", "subscriptionKeys": ["hotel:h_mirador"], "occurredAt": "2026-12-18T09:30:00Z" }
```
Response `202 { affected: <number of (user, definition) pairs re-resolved> }`.

Pipeline: find definitions whose data sources produce any of the `subscriptionKeys` for some user → re-resolve
their snapshots for every family → compare hashes with the stored snapshot → for changed ones, find devices with
instances of that definition → schedule a debounced push per device.

## Push dispatch

- One debounce timer per device. A push is sent at most once per `PUSH_MIN_INTERVAL_SECONDS` (default 10 in dev; the
  definition's `refresh.minIntervalMinutes` is the production intent). Changes inside the window are coalesced: the
  latest state wins, because the device fetches the latest snapshot anyway.
- **Widget push** (iOS 26+) to the `widget` token: `apns-push-type: widgets`, `apns-topic: <APNS_BUNDLE_ID>.push-type.widgets`,
  `apns-priority: 10`, payload `{"aps":{"content-changed":true}}`. ⚠ Verify the names against Apple's current docs.
- **Fallback silent push** to the `apns` token: `apns-push-type: background`, `apns-topic: <APNS_BUNDLE_ID>`,
  `apns-priority: 5`, payload `{"aps":{"content-available":1}}`. The app then calls `WidgetCenter.reloadAllTimelines()`.
- APNs auth: ES256 JWT from the `.p8` key (`APNS_KEY_PATH`, `APNS_KEY_ID`, `APNS_TEAM_ID`), cached for 50 minutes.
  Host is `api.sandbox.push.apple.com` or `api.push.apple.com` depending on the token's `environment`.
- `410` with reason `Unregistered` or `BadDeviceToken` → delete that token.
- Without APNs configuration the dispatcher uses a **log transport**: it records `push.sent` with `transport:"log"`,
  so the whole pipeline can be demonstrated without an Apple account.

## Event log

`EventLogEntry = { id, at (ISO), type, deviceId?, definitionId?, family?, detail: object }`, where `type` is one of
`event.received`, `snapshot.resolved`, `snapshot.unchanged`, `push.scheduled`, `push.sent`, `push.failed`,
`snapshot.fetched`, `snapshot.not_modified`, `device.paired`, `device.revoked`, `definition.published`.
`snapshot.fetched` after `push.sent` is how the PoC proves delivery (the end-to-end latency for H1).

## Bindings

Any string prop in an authored node may contain `{{ JSONata }}`.
- A string that is exactly one `{{ expr }}` takes the **raw** value (number, boolean, array…).
- Otherwise each `{{ expr }}` is converted to a string and spliced into the text.
- `undefined` results drop the prop. Chart `data` that resolves to a single object is wrapped in an array.
- Scope: `{ user: { id, name, locale, timeZone, defaultHotel }, now: ISO, <dataSource.id>: <source output> }`.
- Custom functions, formatted with the user's locale: `$number(n, digits?)`, `$currency(n, code)`, `$percent(n)`,
  `$compact(n)` (1.2K), `$date(iso, style?)` with style `short|medium|long`, `$time(iso)`.
- Each expression is limited to 1 s of wall-clock time and a recursion depth of 100. Evaluations run one at a
  time in the process, so each timebox measures only its own expression. The limit stops runaway loops; it is not
  a latency target (expressions normally take well under 1 ms).
