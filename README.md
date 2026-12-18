# widgfred

**Design iOS widgets in the browser, bind them to live data, and push them to iPhones — without an App Store release.**

This repository is a proof of concept for the platform described in [`docs/widget-platform-spec.md`](docs/widget-platform-spec.md).
It exists to validate three hypotheses before we invest in the MVP (see [`docs/mvp-plan.md`](docs/mvp-plan.md)):

| | Hypothesis | What the PoC shows |
|---|---|---|
| **H1** | Server-defined widgets can update within ~1 minute of a data change, inside iOS budgets | The full pipeline: webhook → resolve → diff → debounced push → snapshot fetch, with an **Activity** view that measures push → fetch latency |
| **H2** | A non-engineer can build and publish a widget in minutes | Templates + a layer tree + a property panel with point-and-click data bindings, live preview at real point sizes |
| **H3** | The layout can be data, not code | One declarative schema rendered by React (preview) and SwiftUI (device), checked against shared golden fixtures |
| **H4** | A widget can open into a simple full-screen "artifact app", also designed in the builder | **Screens**: tap a headline in the *News reader* widget → the article opens full screen in the companion app |

```
┌──────────────────┐  publish   ┌───────────────────────────┐  APNs push   ┌─────────────────────────┐
│ apps/builder     │──────────▶ │ apps/api                  │────────────▶ │ ios/                    │
│ React + Vite     │            │ Hono + node:sqlite        │              │ SwiftUI app + WidgetKit │
│ templates, tree, │ ◀───────── │ registry · resolver       │ ◀─────────── │ extension rendering the │
│ properties, JSON │  preview   │ (JSONata) · snapshots ·   │  GET snapshot│ same schema (WidgetCore)│
│ preview, devices │            │ event ingest · dispatcher │  (ETag)      │                         │
└──────────────────┘            └────────────▲──────────────┘              └─────────────────────────┘
                                             │ signed webhooks / acting-user API calls
                                     ┌───────┴────────┐
                                     │ mock web app   │  (stands in for "our web app": hotel bookings)
                                     └────────────────┘
                     packages/schema — the contract: Zod schemas, JSON Schema, templates, golden fixtures
```

## Quick start (web + API, ~2 minutes)

Requirements: Node.js ≥ 22.13 (uses the built-in `node:sqlite`). Nothing else — no Docker, no database server.

```sh
npm install
npm run dev            # API on http://localhost:8787, builder on http://localhost:5173
```

Then open http://localhost:5173 and:

1. **Widgets → New widget →** pick *Bookings today*. Edit text, colors, icons; click a field's bind button to bind it to live data.
2. **Publish.** Validation runs (schema, budgets, contrast); a version is created and snapshots are resolved.
3. **Activity → Simulate a booking.** Watch `event.received → snapshot.resolved → push.scheduled → push.sent`.
   Without APNs credentials the dispatcher uses a *log transport*, so the whole pipeline is visible with no Apple account.
4. **New widget → News reader.** Switch the preview to *Interact* and click a headline: the *article* screen opens with
   that story. Edit the screen like a widget (Screens tabs); **Activity → Publish a news story** updates the headlines.

## Widgets that open into apps (screens)

A widget definition can include **screens**: full-screen layouts built from the same nodes (plus `ScrollView`),
resolved on the server with the tap's params. Any node can carry `open: { screen, params }`:

```jsonc
// widget (medium): one row per story, generated from data with `repeat`
{ "type": "VStack", "repeat": { "items": "{{ news.items }}", "as": "item", "limit": 3 },
  "children": [{ "type": "Text", "text": "{{ item.title }}",
                 "open": { "screen": "article", "params": { "id": "{{ item.id }}" } } }] }
// screen "article": params are in scope
{ "type": "Text", "text": "{{ news.items[id = $$.params.id].body }}" }
```

On iOS the tap becomes a deep link (`widgfred://open?definition=…&screen=article&params=…`). Medium/large widgets get
one link per node; **small widgets support only one whole-widget tap** (iOS rule). The app fetches the screen and shows
it full screen; links inside a screen push the next one. Screens are always fetched fresh when opened, never pushed.

## On a phone or simulator

See [`ios/README.md`](ios/README.md). In short: `cd ios && make generate`, run the **Widgfred** scheme, then in the builder
**Devices → Add device** and enter the code in the app (or scan the QR code with the Camera app). Add the widget to the Home
Screen and pick your published definition. `npm run demo:booking` changes the data; the widget follows.

| Path | Needs | Status in this PoC |
|---|---|---|
| Silent push + timeline refresh | Simulator (`xcrun simctl push`) or a device with an Apple Developer account | Implemented, builds and is unit-tested |
| **WidgetKit push updates (iOS 26)** | Xcode 26 + an iOS 26 device + APNs key | Code written behind `#if compiler(>=6.2)`; **not compiled or run yet** (built on Xcode 16.4) |

## Repository layout

| Path | What |
|---|---|
| [`packages/schema`](packages/schema) | The contract. Hand-written TS types, Zod schemas (resolved and authored modes from one source), JSON Schema export, colors, family sizes, validation (budgets, contrast), templates, **golden snapshot fixtures** used by the TS and Swift tests |
| [`apps/api`](apps/api) | Builder, device and webhook APIs; JSONata binding resolver; snapshot store; event pipeline; per-device debounce; APNs over HTTP/2 with a log fallback; mock web app. See its README |
| [`apps/builder`](apps/builder) | Web builder: template gallery, layer tree, property panel, Monaco JSON view, per-family preview, publish/versions, devices with QR pairing, activity timeline. See its README |
| [`ios`](ios) | XcodeGen project: app (pairing, on-device gallery, diagnostics), widget extension, `WidgetCore` Swift package (models, renderer, API client, Keychain, cache). See its README |
| [`docs`](docs) | Spec, MVP plan, API contract |

## Tests

```sh
npm test                                   # schema + API + builder (vitest)
npm run typecheck
cd ios/WidgetCore && swift test            # Swift models, renderer, API client (macOS)
cd ios && make generate && make build-sim  # app + extension, unsigned simulator build
```

The golden fixtures in `packages/schema/fixtures/snapshots` are decoded and rendered by **both** the web preview tests
and the Swift tests, so a schema change that breaks either renderer fails CI.

## PoC shortcuts (deliberate)

These keep the repo a one-command clone. Each maps to an MVP choice in [`docs/mvp-plan.md`](docs/mvp-plan.md).

| PoC | MVP |
|---|---|
| `node:sqlite`, in-process debounce timers | Postgres + Graphile Worker (`job_key` debounce) |
| Single demo user, no builder login | Web app SSO |
| Mock web app inside the API process, called over HTTP with a service token + `X-Acting-User` | Same pattern against the real web app; OAuth token exchange before customers |
| Opaque device token in the Keychain | Secure Enclave key + signed requests |
| Two mock data sources (bookings, news), Home Screen families only, no buttons | Real sources, Lock Screen, App Intent actions (M3) |
| Screens are read-only layouts | Images, forms/actions inside screens if the pilot asks for them |

## Findings so far

- **WidgetKit has no per-placement ID**, so an "instance" is `(device, definition, family)`, and snapshots are resolved once
  per `(user, definition, family)` and shared across devices (cheaper than the spec's per-instance model).
- **JSONata's timeout is wall-clock across awaits**: concurrent evaluations spent each other's budget and publish failed
  under load. Evaluations are now serialized and the limit is a 1 s runaway guard (see `apps/api/src/resolver/bindings.ts`).
- **`fullBleed` can't vary per entry** (`contentMarginsDisabled()` is a configuration modifier); the renderer applies margins itself.
- **`AsyncImage` doesn't work in widgets**, which is why images are out of the PoC schema (server-side proxy is MVP work).
- Open: the real **iOS 26 widget push budget** — the first thing to measure on a device.
