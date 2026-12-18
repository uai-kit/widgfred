# Widget Platform — Technical Spec (v0.1, draft)

**Status:** Draft for discussion
**Owner:** Marcos
**Date:** 2026-12-18

---

## 1. Summary

A platform for designing iOS widgets in a **web builder**, binding them to **data from our web app**, and delivering them to **paired iPhones/iPads**. A native iOS companion app hosts a WidgetKit extension that renders a server-defined layout schema with SwiftUI. The backend resolves data, then pushes updates to devices through APNs widget push updates, so widgets stay fresh without the user opening the app.

```
┌──────────────┐    publish     ┌──────────────────────┐   APNs push    ┌──────────────────────┐
│ Web Builder  │ ─────────────▶ │ Backend              │ ─────────────▶ │ iOS Companion App    │
│ (React)      │                │ - Widget registry    │                │ - Pairing / auth     │
│ - Canvas     │ ◀───────────── │ - Data resolver      │ ◀───────────── │ - Widget extension   │
│ - Bindings   │   preview      │ - Snapshot store     │  fetch snapshot│   (SwiftUI renderer) │
│ - Devices    │                │ - Push dispatcher    │  + actions     │ - App Intents        │
└──────────────┘                └──────────────────────┘                └──────────────────────┘
                                          ▲
                                          │ API / webhooks
                                  ┌───────┴────────┐
                                  │ Our web app    │
                                  │ (data sources) │
                                  └────────────────┘
```

## 2. Goals and non-goals

**Goals**
- G1. Non-engineers can make a widget in the browser, see a live preview at every size, and publish it in minutes.
- G2. Widgets show authenticated, per-user data from our web app.
- G3. Updates reach devices within about a minute of a data change, while staying inside iOS budgets.
- G4. Interactive widgets: buttons and toggles that call back into our backend (iOS 17+ App Intents).
- G5. Support several widget kinds and families: Home Screen small/medium/large (plus extraLarge on iPad) and Lock Screen accessories.
- G6. Adding a new widget design never needs an App Store release, because the layout is data, not code.

**Non-goals (v1)**
- Android or macOS widgets. The schema should stay platform-neutral so they can come later.
- Arbitrary user code running on the device (no JS runtime in the extension for v1; see §12).
- Live Activities and Dynamic Island. They're a natural v2.
- A public marketplace for widget templates.

## 3. Glossary

| Term | Meaning |
|---|---|
| **Widget Definition** | A versioned layout tree, data bindings and actions, authored in the builder |
| **Widget Instance** | A definition placed on a specific device in a specific family. Created when the user adds the widget on iOS and picks the definition in the widget's configuration |
| **Snapshot** | A fully resolved render tree (bindings replaced by values) for one instance and one family, plus timeline entries |
| **Data Source** | A named connection to our web app's data (REST endpoint, GraphQL query, or internal service) |
| **Device** | A paired iOS install, identified by `deviceId`, holding a credential and APNs tokens |

## 4. Users and core flows

### 4.1 Pair a device
1. The user opens **Devices → Add device** in the web builder, which shows a QR code holding a one-time pairing code (TTL 5 min, single use).
2. In the iOS app, the user scans it, or types the 8-character code.
3. The app generates a P-256 key pair in the Secure Enclave and sends `POST /devices/pair {code, publicKey, model, osVersion, appVersion}`.
4. The backend links the device to the user and returns `{deviceId, refreshToken}`.
5. The app stores the credentials in a **shared Keychain access group**, so the widget extension can read them.
6. The app registers for remote notifications and for widget push tokens (§7), then uploads them.

Unpair from either side revokes the credential and deletes the push tokens.

### 4.2 Make and publish a widget
1. The user creates a definition from scratch or from a template.
2. They lay out nodes on a canvas with a per-family preview (§6.3).
3. They bind fields to data sources, for example `{{ bookings.today.count }}`.
4. They set the refresh policy: on data change (push), on an interval, or both.
5. They press **Publish**. The backend validates the definition (schema, layout fit, contrast, size budget), creates version `n+1`, and pre-resolves snapshots for existing instances.
6. Paired devices get a push. Widgets already on Home Screens update to the new version, unless the instance is pinned to a version.

### 4.3 Place a widget on iOS
1. The user long-presses the Home Screen, opens **Add Widget**, picks our app, and chooses a family.
2. In **Edit Widget**, an `AppIntentConfiguration` lists the user's published definitions (a dynamic `AppEntity` query against the backend, with a cached copy in the App Group).
3. The extension registers the instance with `POST /instances {deviceId, definitionId, family, kind}` on its first timeline request.

### 4.4 Data changes
1. Our web app emits a domain event (webhook, queue message or CDC), for example `booking.created`.
2. The resolver finds affected instances through a subscription index (source → definitions → instances).
3. It re-resolves snapshots, diffs them against the last snapshot, and continues only if the render tree changed.
4. The push dispatcher sends a widget push (§7), throttled per device.
5. iOS reloads the timeline. The extension fetches `GET /snapshots/{instanceId}` and renders it.

### 4.5 Tap an action
1. Buttons and toggles in the snapshot carry `{actionId, args}`.
2. A generic `PerformWidgetAction: AppIntent` runs in the extension process and calls `POST /actions` with a signed device token.
3. The backend runs the action against our web app, re-resolves the snapshot, and returns it inline.
4. The intent writes the snapshot to the App Group cache and calls `WidgetCenter.shared.reloadTimelines(ofKind:)`.
5. Optimistic UI: the schema can declare an `optimisticState` patch, applied before the network call.

## 5. Architecture

### 5.1 Web builder (React + TypeScript)
- A canvas editor over the layout tree (§6). The tree is the source of truth; the visual editor and a JSON/code view both edit it.
- **Preview renderer:** a web (React) renderer of the same schema at exact point sizes per family, in light, dark and tinted/clear modes. It's an approximation; the device is the final authority (§6.4).
- A binding editor with autocomplete from data-source introspection (JSON Schema or GraphQL types), plus sample data.
- A device manager covering pairing, device list, last seen and push health.
- Version history, diff, rollback, and pinning an instance to a version.

### 5.2 Backend
| Service | Responsibility |
|---|---|
| **Registry API** | CRUD for definitions and versions, validation, templates |
| **Device service** | Pairing, credentials, APNs token storage, revocation |
| **Data resolver** | Runs data-source queries with the *user's* auth context, evaluates bindings and expressions, and produces snapshots |
| **Snapshot store** | The last snapshot per instance (Redis or Postgres), with hash and timestamp |
| **Event ingest** | Webhooks and queue consumers from our web app, mapped to affected instances |
| **Push dispatcher** | APNs over HTTP/2 with token-based auth (.p8). Per-device throttling, coalescing and budget tracking |
| **Action service** | Runs widget actions, idempotency keys, audit log |

Stack suggestion: TypeScript (Node) for consistency with the builder, Postgres plus Redis, and a queue (SQS or similar) between event ingest, resolver and dispatcher.

### 5.3 iOS companion app (Swift, SwiftUI)
**Targets**
- `App`: pairing, account, a device-status screen, and an in-app gallery of the user's widgets, also useful for debugging.
- `WidgetExtension`: a `WidgetBundle` with a small number of **kinds**, for example `HomeWidget` (system families) and `LockWidget` (accessory families). Each kind is generic and renders any definition.
- Shared framework `WidgetCore`: schema models (Codable), the renderer, API client, cache, and Keychain access.

**Shared storage**
- An App Group container for the snapshot cache, the definitions list and downloaded images.
- A Keychain access group for the device credential.

**Timeline provider**
- `AppIntentTimelineProvider` keyed by the configured definition.
- `timeline(for:in:)`:
  1. Read the cached snapshot and return it right away if the network fails.
  2. Fetch `GET /snapshots/{instanceId}?family=…` with `If-None-Match`.
  3. Download images (pre-sized by the server, total budget per snapshot of about 1 MB).
  4. Build entries from `snapshot.timeline[]`, with a reload policy of `.after(nextRefresh)` or `.never` when push-driven.
- Keep it within the extension's memory ceiling (about 30 MB; measure on device). No large decoding, no unbounded images.

## 6. Widget schema (the core contract)

### 6.1 Principles
- **Declarative tree**, close to SwiftUI primitives, so the iOS renderer is a thin mapping and the web preview stays faithful.
- **Platform-neutral naming**, so Android/Glance is possible later.
- **Versioned.** Every document has `schemaVersion`. The app declares the highest version it supports, and the backend down-levels or refuses.
- **Resolved on the server.** Devices get trees with values, never raw bindings or credentials for upstream sources.

### 6.2 Shape (example)
```jsonc
{
  "schemaVersion": 1,
  "definitionId": "wd_8f2",
  "version": 7,
  "families": {
    "systemSmall": { "root": { "...": "node" } },
    "systemMedium": { "root": { "...": "node" } },
    "accessoryRectangular": { "root": { "...": "node" } }
  },
  "dataSources": [
    { "id": "bookings", "type": "rest", "ref": "ds_bookings_today", "params": { "hotelId": "{{ user.defaultHotel }}" } }
  ],
  "refresh": { "mode": "push", "minIntervalMinutes": 15, "fallbackIntervalMinutes": 60 },
  "actions": {
    "ackAlert": { "type": "http", "ref": "act_ack_alert", "optimisticState": { "alertAcked": true } }
  }
}
```

Node example (authored, before resolution):
```jsonc
{
  "type": "VStack", "align": "leading", "spacing": 4,
  "children": [
    { "type": "Text", "text": "Bookings today", "font": "caption", "color": "secondary" },
    { "type": "Text", "text": "{{ bookings.count | number }}", "font": 34, "weight": "bold",
      "contentTransition": "numericText", "accentable": true, "privacy": true },
    { "type": "Chart", "chart": "bar", "data": "{{ bookings.byHour | map(h => {x: h.label, y: h.n}) }}" },
    { "type": "Button", "action": "ackAlert", "args": { "id": "{{ bookings.alert.id }}" },
      "label": { "type": "Text", "text": "Acknowledge" }, "hidden": "{{ !bookings.alert }}" }
  ]
}
```

### 6.3 Node catalog (v1)
- **Layout:** `VStack`, `HStack`, `ZStack`, `Grid`/`GridRow`, `Spacer`, `Divider`.
- **Content:** `Text` (static and live date styles: `timer`, `relative`, `time`), `Icon` (one bundled icon set, so we don't depend on SF Symbols naming), `Image` (server-proxied URL), `Gauge`, `Progress`, `Chart` (Swift Charts: bar/line/area/point), shapes (`Rectangle`, `RoundedRectangle`, `Circle`, `Capsule`).
- **Interactive:** `Button`, `Toggle` (App Intents), `Link` (deep link or universal link).
- **Common props:** font, weight, design, color, background, padding, frame (`width`, `height`, `maxWidth`, alignment), `cornerRadius`, `opacity`, `lineLimit`, `minScale`, `monospacedDigit`, `hidden`, `privacy` (maps to `.privacySensitive()`), `accentable` (maps to `.widgetAccentable()`), `contentTransition`.
- **Root only:** `containerBackground`, and `fullBleed` (maps to `contentMarginsDisabled`).
- **Colors:** hex, `{light, dark}` pairs, semantic names, linear/radial gradients.

### 6.4 Validation (run on publish and in the builder)
- JSON Schema conformance, and the node allow-list per `schemaVersion`.
- **Layout fit:** a headless layout pass at each family's point size. Measure text with real font metrics (the server uses a SwiftUI-faithful text measurer or a pre-computed metrics table). Reject overflow.
- **Contrast:** 4.5:1 for text under 18 pt and 3:1 otherwise, in light and dark.
- **Budgets:** no more than 400 nodes per family, no more than 8 images, snapshot under 64 KB JSON (excluding images).
- **Rendering modes:** a preview in `accented` and `vibrant` (tinted/clear Home Screen and Lock Screen) to make sure the hierarchy survives without hue.
- **Device ground truth (optional, v1.1):** a "render on my device" button that pushes a preview and uploads a screenshot from the app.

### 6.5 Binding and expression language
- Mustache-like `{{ path | filter }}` with a small, **sandboxed**, pure expression language: no I/O, bounded loops, a time limit.
- Filters: `number`, `currency`, `percent`, `date(format)`, `relative`, `compact` (1.2K), `default(x)`, `map`, `filter`, `take(n)`, `sum`, `max`.
- Formatting runs **on the server**, with the device's locale, time zone and units sent in at registration.
- Use a vetted library (JSONata or CEL), not a home-grown evaluator.

## 7. Update delivery

### 7.1 Mechanisms, in order of preference
1. **WidgetKit push updates (iOS 26+).** The widget extension registers for widget push tokens through WidgetKit's push handler API. The backend sends an APNs push with the widgets push type to topic `<bundleId>.push-type.widgets`, and iOS reloads the timelines of the matching widgets. No app launch is needed. *Confirm the exact API names, headers and payload against current Apple docs before implementation.*
2. **Silent background push** (`content-available: 1`) to the app. The app calls `WidgetCenter.reloadTimelines`. This is best effort, because iOS throttles it heavily and it doesn't work after a force quit.
3. **Timeline policy fallback:** `.after(date)` using `fallbackIntervalMinutes`.

### 7.2 Budgets and throttling
- iOS limits widget reloads (roughly tens per day per widget; push reloads are also budgeted). The dispatcher must:
  - **coalesce:** at most one push per device per `minIntervalMinutes` window, with the latest state winning
  - **diff:** push only when the resolved render tree hash changes
  - **prioritise:** definitions can mark fields as `urgent` (for example an alert), which may skip the coalescing window up to a daily cap
  - **track** per-device push success and 410 Unregistered (drop the token), and expose push health in the builder.
- Use `timeline[]` entries for anything time-based (countdowns, "next event", hourly states), so it needs no push.

### 7.3 Freshness SLOs
| Path | Target |
|---|---|
| Data event → snapshot resolved | p95 < 5 s |
| Snapshot → push sent | p95 < 5 s (outside coalescing window) |
| Push → widget visibly updated | Not controllable; typically seconds, and iOS may defer |
| Fallback staleness bound | Under `fallbackIntervalMinutes` × 2 |

## 8. Security and privacy

- **Device auth:** a Secure Enclave key pair. Requests are signed (DPoP-style), with short-lived access tokens (15 min) minted from the refresh token. The refresh token rotates on use.
- **Data access:** the resolver acts *as the user* with scoped, delegated credentials to our web app. Devices never hold upstream API credentials.
- **Least data:** snapshots contain only rendered values, never raw source payloads.
- **Lock Screen:** a `privacy` flag maps to `.privacySensitive()`, so data is redacted when the device is locked (depending on the user's settings).
- **Revocation:** unpair, user deactivation or org removal revokes the device and purges snapshots and cached data on next contact. The app wipes the App Group cache when it gets a 401 with a revoke code.
- **Actions:** idempotency keys, per-action permission checks, and an audit log (who, which device, what, when).
- **Images:** proxied and resized by the backend (no hotlinking from the device). Strip EXIF.
- **Expression sandbox:** CPU and memory limits, and no network access.
- **Compliance:** treat snapshots as user data (GDPR deletion, retention under 30 days for history).

## 9. API surface (v1)

| Method | Path | Caller | Notes |
|---|---|---|---|
| POST | `/pairing-codes` | Builder | Returns a one-time code and QR payload |
| POST | `/devices/pair` | App | Code plus public key, returns deviceId and refresh token |
| POST | `/devices/{id}/tokens` | App/Ext | APNs device token, widget push token(s) |
| DELETE | `/devices/{id}` | Both | Unpair |
| GET | `/definitions` | Ext (config) | Published definitions for this user, for the `AppEntity` query |
| POST | `/definitions` / PUT `/definitions/{id}` | Builder | Draft edits |
| POST | `/definitions/{id}/publish` | Builder | Validate, version, fan out |
| POST | `/instances` | Ext | Register an instance (definition, family, kind) |
| GET | `/snapshots/{instanceId}?family=` | Ext | ETag support |
| POST | `/actions` | Ext (App Intent) | Runs the action, returns a new snapshot |
| POST | `/preview` | Builder | Resolve a draft against sample or real data |
| POST | `/events` | Our web app | Webhook ingest (HMAC-signed) |

## 10. Data sources

- **v1:** REST/GraphQL endpoints of our web app, registered by engineers as named, typed sources (`ds_*`) with a JSON Schema for output. Builder users pick sources; they can't write raw HTTP.
- **Change signals:** a webhook or queue event per source, with a `subscriptionKey` (for example `hotel:123`). The resolver keeps an index from key to instances.
- **Caching:** per-source TTL, plus request coalescing, so 1,000 devices watching the same hotel cause one upstream call.
- **Later:** third-party sources (Google Calendar, Slack, and so on) through OAuth connectors.

## 11. Observability
- Per-instance timeline: event → resolve → push → snapshot fetched (the fetch confirms delivery).
- Dashboards: push success rate, 410 rate, snapshot fetch latency, resolve errors by source, validation failures on publish.
- In-app diagnostics screen: credential status, last push received, last snapshot per widget, cache size.
- Use `os_log` in the extension, with remote log upload on demand.

## 12. Open questions
1. **"Multimodel" scope:** several widget kinds and families, several data sources per widget, multiple AI models (for example, an LLM summary node resolved on the server), or multimodal (image and text)? This changes §6.3 and the resolver.
2. **Users:** internal staff only (MDM or TestFlight distribution) or customers (App Store)? This affects review, onboarding and multi-tenancy.
3. **One app per org, or white-label?** A single app is assumed.
4. **On-device scripting:** should v2 allow a JS runtime in the extension (JavaScriptCore) for client-side logic, or stay purely server-resolved? Server-resolved is simpler and safer, and is the recommendation for v1.
5. **AI-generated widgets:** a "describe your widget" prompt in the builder that writes the schema. It fits well because the schema is declarative and validated.
6. **Offline and multi-device:** one snapshot per instance, or per user and definition shared across devices? This affects resolver cost.
7. **iPad extraLarge and StandBy** in v1 or v1.1?

## 13. Milestones

| Milestone | Scope | Est. |
|---|---|---|
| **M0 — Spike** | Hard-coded JSON snapshot rendered by the SwiftUI renderer in small and medium; widget push update proven end to end on a real device | 1 wk |
| **M1 — Pipeline** | Pairing, device auth, snapshot API, App Group cache, one data source, push on change | 2–3 wks |
| **M2 — Builder MVP** | JSON/code editor plus live web preview, bindings with autocomplete, publish and versioning, validation (schema, fit, contrast) | 3 wks |
| **M3 — Interactivity** | App Intent actions, optimistic state, Lock Screen accessories, rendering modes | 2 wks |
| **M4 — Visual editor and polish** | Drag-and-drop canvas, templates, device-health UI, observability, TestFlight beta | 3–4 wks |

**MVP definition:** M0–M2. A staff user pairs a phone, publishes a widget bound to one live data source, and sees it update within a minute of a data change.

## 14. Risks
| Risk | Mitigation |
|---|---|
| iOS reload/push budget makes widgets feel stale | Diff and coalesce, timeline entries for time-based content, `urgent` tier, clear "as of" display when stale |
| Web preview doesn't match the SwiftUI layout | Shared metrics table, server-side fit check, on-device screenshot loop (§6.4) |
| Extension memory or time limits | Server-sized images, node and size budgets, cached fallback |
| Schema evolution breaks old app versions | `schemaVersion` negotiation, server down-levelling, minimum app version gate |
| App Store review (dynamic UI) | Layout is data, not code, and there's no downloaded executable code. Document this in review notes |
