<div align="center">

# widgfred

**Design iPhone widgets on the web, bind them to live data, and see them on your Home Screen.**

widgfred is a widget builder and the iPhone app that shows its widgets. You design a widget in
the browser, connect it to a web API or to a list you keep, and publish it; the phone picks it
up without a new app release. Widgets can have buttons, and can open into full-screen mini apps
designed the same way.

[![CI](https://github.com/uai-kit/widgfred/actions/workflows/ci.yml/badge.svg)](https://github.com/uai-kit/widgfred/actions/workflows/ci.yml)
[![security](https://github.com/uai-kit/widgfred/actions/workflows/security.yml/badge.svg)](https://github.com/uai-kit/widgfred/actions/workflows/security.yml)
![iOS 17+](https://img.shields.io/badge/iOS-17%2B-lightgrey)
![status: proof of concept](https://img.shields.io/badge/status-proof%20of%20concept-yellow)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

<img alt="The widgfred builder editing a Water widget, next to an iPhone Home Screen with a widgfred widget" src="docs/images/hero.png" width="860">

</div>

> [!NOTE]
> widgfred is a proof of concept and moves fast. Instant updates need push, which needs a paid
> Apple Developer account (and Xcode 26 for iOS 26 widget push). On a free account the app and
> widgets work, and widgets refresh on a schedule and whenever you open the app.

## Why widgfred

A Home Screen widget is a small native app: SwiftUI, a widget extension, timelines, an App Store
release for every change. widgfred makes the layout data instead of code, so a widget is
something you design and publish, not something you ship.

- **Design on the web.** Start from a template, edit a layer tree and a property panel, and see
  every widget size at real point sizes, in light and dark, with sample or live data.
- **Live data, no code.** Load data from any web API (with secrets that never leave the server),
  or keep it in widgfred: lists to check off, counters, choices, dates. Point at a field to bind
  it; JSONata expressions for the rest.
- **Home Screen and Lock Screen.** Every size, including the round, rectangle and one-line Lock
  Screen widgets, designed in the same editor.
- **Buttons that work.** + and −, check marks and choices run on the Home Screen. Taps made
  offline are saved on the phone and sent later, and every tap can be undone for a moment.
- **Widgets that open into apps.** A tap opens a full-screen screen, also designed in the
  builder: an article, a habit list, a history chart.
- **One format, two renderers.** One schema rendered by React in the builder and by SwiftUI on
  the phone, checked against the same golden fixtures in both test suites.

## A tour

| | |
| --- | --- |
| <img alt="Template gallery" src="docs/images/templates.png"> **Templates**: weather, Hacker News, Bitcoin, habits, water, mood, and business examples | <img alt="Widget editor" src="docs/images/builder-editor.png"> **Editor**: layer tree, properties, every size side by side |
| <img alt="Screen designer" src="docs/images/screen-designer.png"> **Screens**: the full-screen mini app a widget opens, designed the same way | <img alt="Data and settings" src="docs/images/data.png"> **Data**: web APIs and built-in lists, refresh by push or on a timer |
| <img alt="A widgfred widget on the iPhone Home Screen" src="docs/images/phone-home.png" width="300"> **On the Home Screen**: rendered natively by WidgetKit | <img alt="A habits mini app on iPhone" src="docs/images/phone-screen.png" width="300"> **On the phone**: the mini app, with check-ins that sync |

## Quick start

You need Node.js 22.13 or later (it uses the built-in `node:sqlite`). Nothing else: no Docker,
no database server.

```sh
git clone https://github.com/uai-kit/widgfred
cd widgfred
npm install
npm run dev            # API on http://localhost:8787, builder on http://localhost:5173
```

Open http://localhost:5173, then:

1. **Widgets → New widget →** pick a template. Edit text, colors and icons; press a field's
   **bind** button to connect it to data.
2. **Publish.** It checks the widget (format, size budgets, contrast), saves a version and
   resolves it for every size.
3. **Activity** shows what happens next: data changes, snapshots, pushes. Without Apple
   credentials pushes go to a log, so the whole flow is visible with no Apple account.

### On an iPhone or the simulator

You need macOS, Xcode 16 and [XcodeGen](https://github.com/yonaskolb/XcodeGen). Copy
`ios/Config.local.xcconfig.example` to `ios/Config.local.xcconfig` with your own signing team,
then:

```sh
cd ios && make generate   # then run the Widgfred scheme in Xcode
```

In the builder, **Devices → Add device** shows a code (and a QR code) to enter in the app. Add a
widgfred widget to the Home Screen and pick your widget. [ios/README.md](ios/README.md) has the
details: pairing, the free-account limits, push.

## How it works

```
┌──────────────────┐  publish   ┌───────────────────────────┐  push        ┌─────────────────────────┐
│ apps/builder     │──────────▶ │ apps/api                  │────────────▶ │ ios/                    │
│ React + Vite     │            │ Hono + node:sqlite        │              │ SwiftUI app + WidgetKit │
│ templates, tree, │ ◀───────── │ registry · resolver       │ ◀─────────── │ extension rendering the │
│ properties, JSON │  preview   │ (JSONata) · snapshots ·   │  GET snapshot│ same schema (WidgetCore)│
│ preview, devices │            │ events · taps · undo      │  (ETag)      │                         │
└──────────────────┘            └───────────────────────────┘              └─────────────────────────┘
                     packages/schema: the contract (Zod schemas, JSON Schema, templates, golden fixtures)
```

The server resolves each published widget into a **snapshot** per size: the layout with the data
filled in. The phone fetches snapshots (with an ETag), caches them in the App Group, and the
widget extension draws them with SwiftUI. A data change resolves new snapshots and nudges the
phone.

A widget can include **screens**, full-screen layouts built from the same nodes, resolved with the
tap's parameters:

```jsonc
// widget (medium): one row per story, generated from data with `repeat`
{ "type": "VStack", "repeat": { "items": "{{ news.items }}", "as": "item", "limit": 3 },
  "children": [{ "type": "Text", "text": "{{ item.title }}",
                 "open": { "screen": "article", "params": { "id": "{{ item.id }}" } } }] }
// screen "article": params are in scope
{ "type": "Text", "text": "{{ news.items[id = $$.params.id].body }}" }
```

More: [docs/api.md](docs/api.md) (the HTTP API), [docs/widget-platform-spec.md](docs/widget-platform-spec.md)
(the platform this proves out), [docs/mvp-plan.md](docs/mvp-plan.md).

## Repository layout

| Path | What |
|---|---|
| [`packages/schema`](packages/schema) | The contract: TypeScript types, Zod schemas, JSON Schema export, colors, sizes, validation, templates, golden snapshot fixtures used by the TS and Swift tests |
| [`apps/api`](apps/api) | Builder, device and webhook APIs; JSONata resolver; web data sources; snapshot store; taps and undo; push with a log fallback; a mock web app |
| [`apps/builder`](apps/builder) | The web builder: templates, layer tree, properties, JSON view, previews, publishing, devices, activity |
| [`ios`](ios) | XcodeGen project: the app (pairing, app hub, mini apps, diagnostics), the widget extension, and the `WidgetCore` Swift package |
| [`docs`](docs) | Spec, MVP plan, API |

## Tests

```sh
npm run typecheck && npm test && npm run build   # schema, API, builder (vitest)
cd ios/WidgetCore && swift test                  # Swift models, renderer, tap queue, API client
cd ios && make generate && make build-sim        # app + widget extension, unsigned simulator build
```

The golden fixtures in `packages/schema/fixtures/snapshots` are decoded and rendered by both the
web preview tests and the Swift tests, so a schema change that breaks either renderer fails CI.

## Status and roadmap

What works today, what's next and what the proof of concept leaves out on purpose:
[ROADMAP.md](ROADMAP.md). What changed: [CHANGELOG.md](CHANGELOG.md).

Findings so far:

- **WidgetKit has no per-placement ID**, so an "instance" is (device, widget, size), and snapshots
  are resolved once per (user, widget, size) and shared across devices.
- **JSONata's timeout is wall-clock across awaits**: concurrent evaluations spent each other's
  budget. Evaluations are serialized and the limit is a 1 s runaway guard.
- **`fullBleed` can't vary per entry** (`contentMarginsDisabled()` is a configuration modifier),
  so the renderer applies margins itself.
- **`AsyncImage` doesn't work in widgets**, which is why images are out of the schema for now.
- Open: the real **iOS 26 widget push budget**, the first thing to measure on a device.

## Contributing

Issues are welcome; pull requests come from the maintainer only. See
[CONTRIBUTING.md](CONTRIBUTING.md), and report security problems privately ([SECURITY.md](SECURITY.md)).

## License

[MIT](LICENSE)
