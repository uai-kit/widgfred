# widgfred iOS companion (PoC)

SwiftUI app + WidgetKit extension that render the server-defined widget schema (`packages/schema`) and receive
updates by silent push (verified path) or iOS 26 widget push (written, **unverified** — see the end).

```
ios/
  Config.xcconfig      identity: BUNDLE_ID_PREFIX, DEVELOPMENT_TEAM, APP_GROUP, ...
  project.yml          XcodeGen spec → Widgfred.xcodeproj (git-ignored, generated)
  Makefile             generate / build-sim / test-core
  App/                 app target: pairing, Apps hub + app pages, "Open mini app" intent, diagnostics, push registration
  Widgets/             widget extension: HomeWidget, SelectDefinitionIntent, timeline provider, push handler (iOS 26)
  WidgetCore/          Swift package: schema models, SwiftUI renderer, API client, Keychain, snapshot cache
  Support/             sample APNs payload for the simulator
```

## Requirements

- Xcode 16+ (developed on Xcode 16.4, Swift 6.1, iOS 18.5 SDK). The app targets iOS 17.0.
- XcodeGen (`brew install xcodegen`; the Makefile also finds `../.tools/xcodegen/bin/xcodegen`).
- For **widget push** (iOS 26): Xcode 26 and a physical iOS 26 device. For **real APNs delivery** of any kind: a paid
  Apple Developer account and a physical device (the simulator can't register for real APNs).

## Setup

1. Copy `ios/Config.local.xcconfig.example` to `ios/Config.local.xcconfig` (git-ignored) and fill it in. Set
   identity there, not in Xcode's Signing pane: `make generate` rewrites the project. Its values override
   `ios/Config.xcconfig`:
   - `BUNDLE_ID_PREFIX` — e.g. `com.yourcompany.widgfred`. The app's bundle ID is exactly this value and the
     extension's is `<prefix>.widgets`. It must match the API's `APNS_BUNDLE_ID` for real pushes.
   - `DEVELOPMENT_TEAM` — your 10-character Team ID (leave empty for unsigned simulator builds).
   - `ENTITLEMENTS_VARIANT = -nopush` for a **free Personal Team**, which can't sign the Push Notifications
     capability. Everything works except pushes; widgets refresh on their timeline instead. Leave it empty with a
     paid account.
   - `APP_GROUP` defaults to `group.$(BUNDLE_ID_PREFIX)`; register it (and the keychain group
     `<TeamID>.<prefix>.shared`, created automatically by Xcode) for both targets in the developer portal.
2. `cd ios && make generate` → creates `Widgfred.xcodeproj`.
3. `open Widgfred.xcodeproj`, pick the **Widgfred** scheme and an iPhone simulator, Run.
   - In Xcode, set *Signing & Capabilities → Team* only if you have one; for the simulator "Sign to Run Locally"
     is enough and embeds the entitlements, so the App Group and shared Keychain group work between app and widget.
4. Start the API on the Mac (default `http://localhost:8787`), open the builder, **Devices → Add device**.
5. In the app: type the 8-character code (API URL defaults to `http://localhost:8787` in the simulator), or scan the
   builder's QR code with the **Camera app** on a real device — it opens `widgfred://pair?code=…&api=…` and the app
   pre-fills the form (you still tap *Pair*; links are never auto-paired). On a physical device the API URL must be the
   Mac's LAN address (`http://192.168.x.x:8787`); `NSAllowsLocalNetworking` permits plain HTTP for that.
6. Add the widget: long-press the Home Screen → **+** → widgfred → pick a size → Edit Widget → choose a published definition.
   For the Lock Screen: long-press the Lock Screen → **Customize** → Lock Screen → tap the widget area → widgfred, then tap the
   placed widget to choose the definition.

Make targets (from `ios/`):

| Command | What it does |
|---|---|
| `make generate` | XcodeGen → `Widgfred.xcodeproj` |
| `make build-sim` | `xcodebuild … -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build` |
| `make test-core` | `swift test` in `WidgetCore` (macOS; decodes the golden fixtures, API client with a URLProtocol stub, etc.) |

## How it works

- **Pairing** (`App/AppModel.swift`): `POST /v1/device/pair` → `{deviceId, token}` stored in the Keychain
  (`kSecAttrAccessibleAfterFirstUnlock`, shared access group). Then the app registers for remote notifications and uploads
  the APNs token (`POST /v1/device/tokens`, kind `apns`, environment `sandbox` in Debug / `production` in Release).
- **Widget** (`Widgets/`): `HomeWidget` (small/medium/large) with `SelectDefinitionIntent`. The timeline reads the cache,
  fetches `GET /v1/device/snapshots/:id?family=` with `If-None-Match` (304/204 keep the cache), falls back to the cache on
  network errors, and reloads `.after(nextRefresh)`. The snapshot GET registers the instance server-side, so there's no
  separate `/instances` call. A small "as of HH:mm" chip appears when the data is older than the fallback interval
  (inferred from `nextRefresh − generatedAt`, ≥ 15 min).
- **Renderer** (`WidgetCore/Sources/WidgetCore/Render`): `SnapshotView` + recursive `NodeView`. An app page's **Widgets**
  section renders the definition with the *same* `SnapshotView` at real family point sizes (158×158, 338×158,
  338×354 pt), light and dark — the on-device ground truth for the builder preview. Opening the page fetches a
  snapshot per (definition, family), which registers those instances for push fan-out on this device.
- **Apps** tab: the hub of the mini apps (next section).
- **Diagnostics** tab: API URL, device ID, where the credential lives, APNs/widget push token status, last silent push,
  cache size, and buttons to reload widgets, clear the cache, verify the credential, and unpair.
- **Revocation**: any `401` from the API → credential, cache and diagnostics flags are wiped and the app returns to pairing.

### Screens (widget → full-screen app)

Any node may carry `open: { screen, params? }` (contract: `docs/api.md` → *Screens*). The resolved snapshot keeps it and the
device turns it into a deep link, built exactly like `openUrl()` in `packages/schema/src/links.ts` (`OpenLink` in WidgetCore):

```
widgfred://open?definition=<definitionId>&screen=<screenId>&params=<URL-encoded JSON>
```

- **Medium/large widgets**: each node with `open` is wrapped in `Link(destination: OpenLink.url(...))`.
- **Lock Screen** (`accessoryCircular`, `accessoryRectangular`, `accessoryInline`): the same `HomeWidget` kind and provider.
  No margins; the system tints everything, and `AccessoryWidgetBackground` is drawn behind round and rectangle when the
  snapshot's `lockScreenBackground` is on (missing = on). Inline shows only its icon and text (no buttons, no marks); round
  shows "Not synced", Undo and "as of" as small symbols; rectangle shows them as on the Home Screen. The rules are plain
  functions in WidgetCore (`AccessoryRules`, `AccessoryMessage`, `Family(widgetFamilyName:)`) with unit tests.
- **systemSmall and the Lock Screen sizes**: WidgetKit only supports a whole-widget tap, so per-node links are **not** rendered; `SnapshotView` applies
  `.widgetURL(...)` with the **first `open` in tree order** (hidden nodes and their subtrees skipped). Other targets in a
  small widget are ignored on the device (the builder validator warns about it).
- **Mini app** (`MiniAppPresentation` in WidgetCore): opened from a widget, `ScreenHost` *is* the app — it replaces the
  Widgets/Diagnostics host and has no close button; you leave with the Home gesture. Coming back from the background ends it
  (the screen stays as it was while in the background, for the app switcher), so the app icon opens the host and the
  next widget tap opens the mini app again. Launch gate: on a cold launch and when coming back from the background the
  app shows a plain screen (neither host nor mini app) until a widget link arrives, or 0.4 s after it becomes active
  (then the host), so a widget tap never flashes the host. A link that arrives before the app leaves the background is
  kept. Opened from an app page (the **Open** button or a tap in a widget preview), it is a
  full-screen sheet with a close button.
  The widget host is the **Apps** tab (below); **Diagnostics** stays next to it.
- **App** (`onOpenURL`): `widgfred://open?...` shows `ScreenHost` as the mini app when paired (pairing links keep working;
  when unpaired the pairing screen is shown and the link is dropped). `ScreenHost` is a `NavigationStack`: it calls
  `GET /v1/device/screens/:definitionId/:screen?params=<URL-encoded JSON>` (always fresh, not cached or pushed), shows a
  loading state, an error state with **Retry** (404 → "no longer exists"; 401 → unpaired like everywhere else), the screen
  rendered by `ScreenView` (title in the nav bar; close button only in the gallery sheet), and a node with `open` pushes the next screen.
- **Renderer**: `ScrollView` → `ScrollView { VStack }` (screens only). The tap strategy comes from the environment
  (`openStrategy`: `.link` in widgets, `.button` in the app, `.none` for small) and the app supplies the `openScreen` action.
  The app page's **Widgets** previews use `.button`: tapping a node with `open` in a rendered widget opens its screen, so
  the feature is testable without placing a widget.
- Params keep their JSON types (`ScalarValue`: string / number / bool). The parser accepts both `+` and `%20` for spaces
  (`URLSearchParams` writes `+`) and tolerates malformed `params` (the screen opens without them).

**Testing in the simulator** (app installed, paired, API running with a published definition that has an `article` screen):

```sh
xcrun simctl openurl booted 'widgfred://open?definition=wd_xxx&screen=article&params=%7B%22id%22%3A%22n1%22%7D'
```

Or open the news app's page in the **Apps** tab and tap a headline in a rendered widget. `swift test` covers decoding of
`packages/schema/fixtures/screens/*`, `OpenLink` build/parse (checked against a URL computed by `links.ts` rules), the
first-`open` selection and the screens request.

### Apps hub (the **Apps** tab)

Widgfred is the hub of the mini apps. The **Apps** tab (`App/AppsView.swift`) lists every published definition from
`GET /v1/device/definitions`: its icon, name, description, "Updated <relative time>" and an **Off** badge when turned off.
Pull to refresh; tap a row for the app page. The row's icon is the definition's `app.icon` on `app.color`, or else the first
letter of its name on a color derived from its id (`AppIcon`, WidgetCore: pure data, unit-tested; drawn by `AppIconView`).

**App page** (`App/AppPageView.swift`), in this order:

1. Header: icon, name, description and **Open** (the main view `home` as a closable sheet; hidden when the app has no
   main view).
2. **Add to Home Screen** (hidden without a main view): see below.
3. **Widgets**: the light/dark previews per family (a tap on a node with `open` presents its screen). When the app is
   turned off they are not fetched: "Turned off: its widgets don't update."
4. **Preferences**: **Turned on** (below).
5. **Activity**: the latest 20 lines from `GET /v1/device/apps/:id/activity` in plain words ("Updated to version 4", "Widget
   updated (small)", "Widget refreshed (medium)", "Opened habits", "Checked off Water"). Consecutive refreshes of one family
   collapse into one line with a count. **Show all** requests `limit=200`. Unknown event types are skipped.
6. **Data** and **Permissions** from `GET /v1/device/apps/:id` ("Habits: 6 items, 143 check-ins since Mar 2", "Connects to
   api.example.com", "Connects to sites chosen by its data" (host `*`), "Gets data from <service>", "Uses your saved key OPENWEATHER_KEY",
   "Saves your check-ins", "Gets updates in the background"). Ids are shown in words (`humanized`: "morning_run" → "Morning run").
7. **About**: "Version N", "Updated <date>", "Updates arrive automatically when the builder publishes".

The plain-words strings live in WidgetCore (`PlainWords.swift`) and are covered by `swift test`.

**Turned on / off.** The **Turned on** switch is stored per definition, per device, in the App Group (`AppPreferences`,
default on, wiped on unpair or revoke). When off, the widget shows "<name> is turned off" / "Turn it on in Widgfred" and
fetches nothing; opening the mini app (from a widget, or the shortcut below) shows "<name> is turned off" with **Turn on**
and **Go to Widgfred**; the Apps row shows **Off**. Turning it back on reloads all widget timelines.

**Open mini app** (`App/OpenMiniAppIntent.swift`). An App Intent, *Open mini app*, with an *App* parameter (the published
definitions that have a main view, from `DefinitionDirectory`: the API, falling back to the App Group cache). It opens
Widgfred straight into that app's main view as the whole app (`openAppWhenRun`; `perform()` hands the route to
`AppModel.shared.presentation.openFromWidget`, exactly like a widget link, so the launch gate treats both the same). A
turned-off app still opens and shows its off state. On a cold launch the intent may arrive after the 0.4 s launch gate, so the hub can show briefly (device check pending). The intent pickers (here and the widget's "Edit Widget") answer from the App Group cache and refresh it from the API in the background (`DefinitionDirectory.cacheFirst`). `WidgfredShortcuts` adds the App Shortcut "Open <app> in Widgfred"; the
Apps list calls `updateAppShortcutParameters()` after it loads so the phrases follow the published apps.

**Add to Home Screen.** iOS has no API for adding a Home Screen icon, so the app page's **Add to Home Screen** sheet shows
the icon preview and offers **Save icon** (the share sheet of a 1024×1024 PNG made by `AppIconRenderer`; no Photos
permission) and **Open Shortcuts** (`shortcuts://`), with these steps:

1. Tap Save icon, then Save Image.
2. Open Shortcuts, tap +, add the action "Open mini app" and choose <name>.
3. Tap the share button, then Add to Home Screen.
4. Tap the icon, choose Choose Photo, pick the saved icon and name it <name>.

If the PNG can't be made the sheet says "Couldn't make the icon image. You can pick any photo instead."

### Check buttons (built-in lists)

A node with `check: { list, item, done }` (docs/api.md → *Check today*) is wrapped by the `checkStrategy` environment value
(without one it renders unwrapped). In widgets (interactive widgets, iOS 17) it becomes `Button(intent: CheckTodayIntent(...))`;
the intent sends `done: !done` (`POST /v1/device/checks`) through the tap queue (see *Offline taps and Undo*) and WidgetKit then reloads the timeline. A
`Button(intent:)` inside a `Link` takes its own taps. In screens a tap sends the same request, reloads the screen and all
widget timelines, ignores taps while the request runs, and shows "Couldn't save your check-in. Try again." on failure,
leaving the state as it was. The `Heatmap` node is drawn natively with `Canvas`.

### Change-a-value buttons (built-in values)

A node with `change: { store, item, op, ... }` (docs/api.md → *Change a value*) is wrapped by the `changeStrategy` environment
value (without one it renders unwrapped) and reads its VoiceOver label from the server's `change.label` ("Add 1 to Glasses, 3 of 8").
In widgets it becomes `Button(intent: ChangeValueIntent(...))` (`ios/Widgets/ChangeValueIntent.swift`). The intent carries the
operation as a string parameter `op` (`add`/`set`/`clear`/`today`) plus an `add` amount and a `set` option, so no optional has to
carry a null, and sends it (`POST /v1/device/values`) through the tap queue with a fresh `requestId` per tap (see *Offline taps and
Undo*); revoked credentials are wiped and a refusal from the server throws its message. WidgetCore builds the body from the resolved `op`
(`ChangeRequestBody`): `{ add }`, `{ set: "<option>" }`, `{ today: true }`, and for a clear the explicit `"set":null`. WidgetKit then
reloads the timeline. In screens a tap sends the same request (fresh `requestId`), reloads the screen and all widget timelines quietly,
ignores taps while a request runs, and shows "Couldn't save. Try again." on failure, leaving the value as it was. The app page words
`value.set` activity ("Glasses: 3 today", "Mood: Good", "Days since smoking: reset to Dec 19"), the "Saves what you log"
permission and stores in Data ("Water: 1 item, 42 entries since Nov 2"). A new Swift file needs `make generate`.

### Offline taps and Undo

Widget intents (`ChangeValueIntent`, `CheckTodayIntent`) and mini-app screens don't call the API directly: they hand the tap to
`TapSender` (WidgetCore `Taps/`), which appends it to the tap queue in the App Group (`widgfred-taps/`, a file lock lets the app
and the extension write at once) with a `requestId` and the tap's `day` in the snapshot's `timeZone`, then sends the
definition's queued taps oldest first. No connection, a timeout, a 5xx, 408 or 429 keeps the tap queued; any other 4xx drops it
(and its Undo) and shows the error; a revoked credential wipes local data. A tap the phone can't even write to the queue
file fails at once ("Couldn't save. Try again."); a queue file it can't read is moved aside as `taps.unreadable-*.json`. The queue is flushed on every widget timeline reload, on each tap, when a
screen loads, and when the app becomes active. Taps older than 23 h or from before yesterday are dropped and counted as
"couldn't be saved", as is a queued undo the server later refuses (409).

While taps wait, `TapDisplay` picks what to show (widgets and screens alike): with exactly one queued tap, its `variant` in
the snapshot and the snapshot's `day` equal to the tap's, the variant root (the server resolved "after this tap") and a
"Not synced" chip; otherwise the cached root and "N changes waiting".

Undo: after a tap every widget of the definition shows an "Undo" button for 60 s, a `Button(intent: UndoTapIntent(...))` for the
latest tap (`lastTap` in the queue file; the timeline adds an entry at +60 s without it). A tap not sent yet is taken out of
the queue; one the server has goes through `POST /v1/device/undo` (queued when offline). Screens show a bar for 5 s ("Saved" or
"Saved on this phone. It will sync when you're back online") with Undo; VoiceOver announces it and keeps it 15 s. The
widget's Undo sits top-left (tap buttons usually sit on the bottom row). The app page shows "N changes waiting to sync"
with "Try now" and "N couldn't be saved" with "OK"; Diagnostics shows both totals and "Send now"; Activity words undone entries ("Glasses: 2 today (undone)").

### Known limitation: `fullBleed`

The schema's `fullBleed` maps to `contentMarginsDisabled()`, which is a `WidgetConfiguration` modifier and cannot change per
timeline entry. So `HomeWidget` **always** disables system content margins, and `SnapshotView` applies the standard 16 pt
margin itself unless `fullBleed` is true. System-adaptive margins (e.g. StandBy) are therefore not honoured.

## Testing silent push in the simulator

Pushes to the simulator need no Apple account:

```sh
# the app must be installed on a booted simulator
xcrun simctl push booted com.example.widgfred ios/Support/silent-push.apns
```

Use your real bundle ID if you changed `BUNDLE_ID_PREFIX` (the payload's `"Simulator Target Bundle"` is only used when you
omit the bundle-ID argument: `xcrun simctl push booted ios/Support/silent-push.apns`). Then open **Diagnostics**: *Last silent
push* shows the time and the widgets reload (`WidgetCenter.reloadAllTimelines()`), which you can confirm as a
`snapshot.fetched`/`snapshot.not_modified` event in the API's event log. Simulators only receive a push while the app is
installed; background delivery of `content-available` pushes is best-effort (and not at all after a force quit on a device).

## Testing widget push on a device (Xcode 26 + iOS 26) — not yet done

1. Open the project in Xcode 26. `Widgets/WidgetPush.swift` compiles in (it's behind `#if compiler(>=6.2)`). Fix any API-name
   mismatches against Apple's docs (the file is marked unverified).
2. Run on a physical iOS 26 device with a real team, App Group and keychain group; add the widget.
3. Diagnostics → *Widget push token* should go from "not received yet" to "present … uploaded".
4. Configure the API with `APNS_KEY_PATH`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID` (= the app's bundle ID), then trigger a
   change (builder → **demo bookings**). Expect the API's `push.sent` (widgets push type, topic
   `<bundle id>.push-type.widgets`) followed by `snapshot.fetched` from the device.

## Unverified

Could not be tested on this Intel Mac (Xcode 16.4, iOS 18.5 SDK, no Apple account, no device):

- **Everything in `Widgets/WidgetPush.swift`** — the iOS 26 push API names (`WidgetPushHandler`, `WidgetPushInfo.token`,
  `WidgetConfiguration.pushHandler(_:)`) and the availability wiring are from memory and are compiled away here.
- **Real APNs delivery** (sandbox or production), including the APNs token upload from a real device, the aps-environment
  entitlement, and silent-push behaviour under iOS throttling.
- **Signed builds**: entitlements (App Group, shared Keychain group) were only checked as build inputs. Without signing the
  Keychain falls back to an app-private item and the cache to the Caches directory — the widget extension can then *not*
  see the credential/cache (Diagnostics shows which mode is active).
- **Widget behaviour in a running simulator/device** (timeline reloads, the "Edit Widget" entity picker, `.contentMarginsDisabled()`
  layout, memory use in the ~30 MB extension limit). The renderer is covered by unit tests (`ImageRenderer` on macOS) and the
  app target compiles in Swift 6 language mode, but no widget has been placed on a Home Screen.
- **Pairing against the real API**: the client was tested against a URLProtocol stub following `docs/api.md`, not against the
  running server.
- **The Apps hub UI** (Apps list, app page, Add to Home Screen sheet, off states, the "Open mini app" intent and its App
  Shortcut phrases) was type-checked against the iOS SDK and its logic is unit-tested in WidgetCore, but not run on a
  simulator or device.
- **Taps inside a real widget** (`Link` on medium/large, `.widgetURL` on small) and the `ScreenHost` UI flow were built and
  unit-tested (`OpenLink`, first-`open` selection, rendering) but not exercised on a running widget or simulator.
- **Swift Charts / Gauge appearance** vs. the web preview (only checked for "renders without crashing").
