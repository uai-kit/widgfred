# MVP plan

Status: agreed direction, 2026-12-18. Source: [`widget-platform-spec.md`](widget-platform-spec.md).

## Decisions

| Question | Decision | Why |
|---|---|---|
| Resolver data access | Service token + `X-Acting-User` on internal, read-only web-app endpoints | The resolver runs with no user present (webhooks, any hour). OAuth token exchange (RFC 8693) before customers or third-party sources |
| Pilot audience | Internal staff via TestFlight | No App Store review risk, can require iOS 26, fast honest feedback. A second wave with 2–3 friendly customers once H1 and H2 pass |
| Builder | Templates + layer tree + property panel; JSON as an advanced tab; AI "describe your widget" as a stretch | JSON-only can't test whether non-engineers can author (G1). A canvas is too expensive for a pilot |
| Hosting | Company infrastructure if self-serve, else Fly.io/Render + Neon | Same network as the web app keeps the service-token pattern simple and safe |

## Hypotheses and kill signals

| # | Hypothesis | Kill signal |
|---|---|---|
| H1 | Server-defined widgets update within ~60 s of a data change, within iOS budgets, without opening the app | Push reloads deferred or capped so hard widgets feel stale |
| H2 | A non-engineer publishes a useful widget in < 15 min | Every pilot user needs an engineer or JSON |
| H3 | People keep the widget and it changes behaviour | Widgets removed within a week (snapshot fetches stop) |
| H4 | Widgets that open into a simple full-screen view ("artifact app", e.g. news reader) are worth building and are authorable | Pilot users rarely tap through (`screen.opened` per widget view), or can't build screens without help |

## Corrections to the spec

1. No per-placement widget ID in WidgetKit → instance = `(deviceId, kind, family, definitionId)`; resolve per `(user, definition, family, locale)`.
2. Widget push tokens are likely per app install, not per widget → coalesce per device; ETags keep refetches cheap. ⚠ verify.
3. Widget push (iOS 26): `apns-push-type: widgets`, topic `<bundleId>.push-type.widgets`, payload `{"aps":{"content-changed":true}}`. ⚠ verify names; measure the real budget with WidgetKit developer mode off.
4. Keychain accessibility must be `AfterFirstUnlock` (timelines reload while locked).
5. `AsyncImage` doesn't work in widgets: download images in the timeline provider.
6. No server-side "SwiftUI-faithful" text measurer: the device is ground truth (in-app gallery + golden fixtures).
7. Widget sizes depend on the device model: preview against a reference device table.
8. Bindings use plain JSONata inside `{{ }}` (the spec's `| filter` syntax isn't JSONata).
9. Pairing needs no in-app scanner: the QR encodes `widgfred://pair?...` and the Camera app opens it.
10. Secure Enclave + DPoP deferred until customers; an opaque, revocable device token is enough for staff.

## Stack (MVP)

pnpm or npm workspaces · Zod 4 schema package with JSON Schema export and golden fixtures · Node LTS + Hono · Postgres +
Drizzle · Graphile Worker (debounce via `job_key`) · APNs over `node:http2` + `jose` · JSONata · Vite + React + Monaco ·
Lucide icons mapped to SF Symbols · Xcode 26, Swift 6, iOS 26 minimum, SwiftPM `WidgetCore`, XcodeGen · swift-snapshot-testing.

The PoC in this repo deliberately swaps Postgres/Graphile for `node:sqlite` and in-process timers so the team can run it
with `npm install && npm run dev`.

## Scope

**In:** pairing via link, device token, unpair · one `HomeWidget` kind (small/medium/large) with `AppIntentConfiguration`
· one data source · event → resolve → hash diff → debounced push → ETag fetch · nodes: stacks, Spacer, Divider, Text (incl.
live date styles), Icon, Gauge, Progress, Chart (bar/line/area), shapes · validation: schema, 400-node budget, 64 KB cap,
contrast · linear versions with rollback · in-app gallery + diagnostics · event log with push → fetch latency.

**Added 2026-12-18:** screens (full-screen layouts opened from a widget tap via deep link), `open` on any node, `repeat`
for data-driven lists, `ScrollView` in screens.

**Deferred:** Lock Screen, App Intent actions (M3) · Secure Enclave / DPoP · server-side layout fit · multiple sources,
GraphQL introspection · version pinning, extraLarge, StandBy · drag-and-drop canvas · images (needs a resizing proxy) ·
Redis/SQS, multi-tenancy.

## Timeline (1–2 engineers, ~6 weeks)

| Week | Milestone | Exit gate |
|---|---|---|
| 1 | **Spike (go/no-go)** on Xcode 26 + iOS 26 device: widget push end to end with the app force-quit; measure extension memory and the daily push budget | Push reloads the widget without launching the app; budget known; memory < ~30 MB |
| 2–3 | **Pipeline** against the real web app, Postgres, TestFlight build | p95 data change → visible update < 60 s across 3 devices for 3 days |
| 4–5 | **Builder** polish with non-engineers; AI mode if the schema is stable | A non-engineer publishes from a template in < 15 min |
| 6 | **Pilot**, 5–10 staff, 2 weeks | Delivery ratio (push followed by fetch) ≥ 90%; p95 freshness; time to first widget; widgets still placed on day 7 and 14; interviews |

The PoC in this repository covers weeks 2–5 at prototype quality, without a real device. Week 1 (the device spike) is the
next step and the one that can kill the project.
