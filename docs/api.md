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
| GET | `/v1/builder/sources` | | `[{ ref, title, description, schema (JSON Schema of the output), sample }]` (registered sources; web API sources live inside definitions, see below) |
| GET | `/v1/builder/templates` | | `WidgetDefinition[]` |
| GET | `/v1/builder/definitions` | | `[{ id, name, description, draftUpdatedAt, publishedVersion \| null, families: Family[] }]` |
| POST | `/v1/builder/definitions` | `{ templateId? }` or a full `WidgetDefinition` without `id` | `201 WidgetDefinition` (a new draft; server assigns `id` = `wd_<random>`) |
| GET | `/v1/builder/definitions/:id` | | `{ draft: WidgetDefinition, publishedVersion: number \| null }` |
| PUT | `/v1/builder/definitions/:id` | `WidgetDefinition` | `200 WidgetDefinition` (saves the draft; schema-checked, `400` with issues if invalid) |
| DELETE | `/v1/builder/definitions/:id` | | `204` |
| POST | `/v1/builder/definitions/:id/publish` | | `200 { version, issues }` or `422 { error:"invalid", issues }` when any issue has `level:"error"` |
| GET | `/v1/builder/definitions/:id/versions` | | `[{ version, publishedAt }]` newest first |
| POST | `/v1/builder/definitions/:id/rollback` | `{ version }` | `200 { version }` (republishes that version's content as a new version) |
| POST | `/v1/builder/preview` | `{ definition: WidgetDefinition, data?: "sample" \| "live", screenParams?: Record<screenId, params> }` | `200 { snapshots: Partial<Record<Family, Snapshot>>, screens: Record<screenId, ScreenSnapshot>, issues: ValidationIssue[], scope: object }` — `scope` is the binding context used (for autocomplete). Each screen resolves with `screenParams[screenId]`, else the params of the first `open` targeting it in the resolved families (tree order: small, medium, large), else `{}` |
| POST | `/v1/builder/pairing-codes` | | `201 { code, expiresAt, pairUrl }` — `code` is 8 chars from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`, single use, TTL 5 min; `pairUrl` = `widgfred://pair?code=<code>&api=<PUBLIC_API_URL url-encoded>` |
| GET | `/v1/builder/devices` | | `[{ id, name, model, osVersion, appVersion, pairedAt, lastSeenAt, tokens: { widget: boolean, apns: boolean }, push: { sent, failed, lastSentAt } }]` |
| DELETE | `/v1/builder/devices/:id` | | `204` (revokes credential, deletes tokens) |
| GET | `/v1/builder/events?deviceId=&limit=100` | | `EventLogEntry[]` newest first (see below) |
| POST | `/v1/builder/demo/bookings` | `{ guest?: string }` | `201 { booking }` — creates a booking in the mock web app, which then sends the signed webhook |
| POST | `/v1/builder/demo/news` | `{ title?: string }` | `201 { story }` — publishes a story at the top of the mock news feed, which then sends a signed `news.published` webhook with key `news:top` |

## Device endpoints

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/v1/device/pair` (no auth) | `{ code, name, model, osVersion, appVersion, locale, timeZone }` | `201 { deviceId, token }` · `400 {"error":"invalid_code"}` for unknown, used or expired codes |
| GET | `/v1/device/me` | | `{ deviceId, userId, name, pairedAt }` |
| POST | `/v1/device/tokens` | `{ kind: "widget" \| "apns", token: "<hex>", environment: "sandbox" \| "production" }` | `204` (upsert per device+kind) |
| DELETE | `/v1/device` | | `204` (unpair from the device side) |
| GET | `/v1/device/definitions` | | `[{ id, name, description?, version, families: Family[], app?, home?, publishedAt }]` — published only, for the Apps list and the `AppEntity` queries. `app` is the definition's `{ icon?, color?, home? }`; `home` is the mini app's main screen (only when `app.home` names a screen; absent = no main view); `publishedAt` is when the current version was published |
| GET | `/v1/device/apps/:definitionId` | | `200 AppDetails`, the app page of one published definition (see "App hub" below). `404 {"error":"not_found"}` if the definition isn't published or isn't the device user's |
| GET | `/v1/device/apps/:definitionId/activity?limit=50` | | `200 ActivityEntry[]`, this user's events for the definition, newest first (see "App hub" below). `limit` is an integer from 1 to 200, default 50; anything else is `400 {"error":"invalid_limit"}`. `404 {"error":"not_found"}` as above, checked before `limit` |
| POST | `/v1/device/instances` | `{ definitionId, family }` | `204` — idempotent upsert of `(deviceId, definitionId, family)`; this is the subscription the push fan-out uses |
| GET | `/v1/device/snapshots/:definitionId?family=systemSmall` | headers: `If-None-Match` | `200 Snapshot` with `ETag: "<hash>"`, or `304`. Also registers the instance implicitly. `404 {"error":"not_found"}` if unpublished or the family isn't defined |
| GET | `/v1/device/screens/:definitionId/:screen?params=<URL-encoded JSON object>` | | `200 ScreenSnapshot` resolved live for the device's user with `params` in scope; logs `screen.opened`. `404 {"error":"not_found"}` if the definition isn't published or has no such screen. `400 {"error":"invalid_params"}` if `params` isn't a JSON object of scalars. `502 {"error":"resolve_failed", issues}` if the screen can't be resolved with those params (e.g. the story left the feed); the app shows an error with Retry |
| POST | `/v1/device/values` | `{ definitionId, store, item, add? \| set? \| today?, requestId?, day? }` (exactly one operation; a clear is the literal `"set": null`) | `200 { value, day }`. Changes a value of a built-in values store; see "Built-in values" below for the errors (`404`, `400 invalid_body`, `400 invalid_change`, `400 too_late`), clamping, `requestId` and `day` |
| POST | `/v1/device/undo` | `{ definitionId, requestId }` | `200 { value, day }` or `200 { done, day }`: undoes a recorded value or check request. See "Offline taps and undo" below |
| POST | `/v1/device/checks` | `{ definitionId, list, item, done, requestId?, day? }` (`list`, `item` and `requestId` match `/^[A-Za-z0-9_-]{1,64}$/`, `done` is a boolean, `day` as for values) | `200 { done, day }`, where `day` is the day written (`YYYY-MM-DD`): the request's `day` (today or yesterday, see "Offline taps and undo"), else today in the user's time zone. Sets (`done: true`) or clears that day's check-in of `item` in the built-in list `list`; idempotent, because the client sends the wanted state, not a toggle. When the state actually changes it logs `check.set` and re-resolves the user's snapshots of the definition **before** answering, so the next `GET /v1/device/snapshots/...` already shows the new `check.done`, then schedules debounced pushes for the families that changed; a request that changes nothing does no further work. If that re-resolve fails, the check-in still counts (`200`) and the stored snapshots are dropped, so the next fetch resolves them again. `404 {"error":"not_found"}` if the definition is unpublished, isn't the device user's, or has no such list or item. `400 {"error":"invalid_body"}` for a malformed body |

Snapshots are resolved per **(user, definition, version, family)** and shared by all of that user's devices.
WidgetKit has no ID for each placed widget, so an "instance" is `(deviceId, definitionId, family)`.

### Families

`Family` is one of `systemSmall`, `systemMedium`, `systemLarge` (Home Screen) and `accessoryCircular`, `accessoryRectangular`,
`accessoryInline` (Lock Screen: round, rectangle, and the one line above the clock). The Lock Screen ones resolve, refresh and
take taps like the others, with these rules (checked on publish):

- **No widget-level `background` or `fullBleed`** (errors). Node backgrounds and colors stay allowed; the system draws the
  Lock Screen in one tint, so contrast isn't checked there.
- **Whole-widget tap**, as in `systemSmall`: the first `open` is used, and several targets give a warning. `change` and
  `check` buttons work in `accessoryCircular` and `accessoryRectangular`.
- **`accessoryInline`** is a `Text`, or an `HStack` of exactly an `Icon` then a `Text`; anything else is an error. It can't
  have buttons: a `change` or `check` anywhere in it is an error (tapping it opens the app).
- **Soft backdrop.** The definition's `lockScreenBackground` (default `true`) draws the system's soft backdrop behind round
  and rectangle sizes. Lock Screen snapshots always carry `lockScreenBackground`, and their hash covers it.
- No content margin; the round size is a circle and the rectangle has 12 pt corners (`familyFrame` in `packages/schema`).

## App hub (app details and activity)

Every published definition is a mini app in the Widgfred app. A definition can set how it looks there and on the Home
Screen with `app: { icon?, color?, home? }`: `icon` is a name from the icon set, `color` a solid color (`#RRGGBB`,
`#RRGGBBAA` or a name like `accent`; no light/dark pairs or gradients), `home` the id of one of its screens, the main view
opened by the app's Open button and its Home Screen icon. Without `home` the app has no main view (no fallback: detail
screens need the params of a tap). Validation errors: `app.icon` (unknown icon), `app.color`, `app.home` (not a screen).

Two read-only calls back the app page in the Widgfred app. Both answer `404 {"error":"not_found"}` unless the definition is
published and belongs to the device's user.

`GET /v1/device/apps/:definitionId` returns

```
AppDetails = { id, name, description?, app?, version, publishedAt, families, screens, home?, permissions, data }
```

- `app`, `version`, `publishedAt`, `families` and `home` are the values of `GET /v1/device/definitions`; `home` is `app.home` and is
  omitted when the app has no main view.
- `screens` is the list of screen ids (`[]` when there are none).
- `permissions` lists what the app can do, in this order:
  - `{ kind: "network", host }`: one per distinct host of its Web API sources, lowercased and without the port. A `{{ }}`
    binding in the host shows as `*` (e.g. `*.zones.test`); `host` is exactly `*` when the whole address comes from data.
  - `{ kind: "service", name }`: one per registered source (`ref`) it uses, by the source's title (data from the company's
    web app; its own hosts are not listed), or by its `ref` when that source is no longer registered. Sources with the same
    title show once.
  - `{ kind: "secret", name }`: one per distinct secret named as `{{ secrets.NAME }}` in a Web API source's URL or headers.
    Names only, never values.
  - `{ kind: "checkins" }`: when it has a built-in list.
  - `{ kind: "values" }`: when it has built-in values ("Saves what you log").
  - `{ kind: "push" }`: always, because updates arrive by push.
- `data` is `{ lists: [{ id, items, checkins, since? }] }`, one entry per built-in list (`id` is the data source id).
  `items` is the number of items in the published version, `checkins` the number of this user's stored check-ins and
  `since` the oldest check-in day (`YYYY-MM-DD`), omitted when there are none.
  An app with built-in values also has `stores: [{ id, items, entries, since? }]` (omitted without one): `items` is the number of
  items of the published version, `entries` the stored values that still belong to an item and fit its kind ("Water: 1 item,
  42 entries since Nov 2"), `since` the oldest day of those (`YYYY-MM-DD`, not counting `date` items), omitted when there is none.

`GET /v1/device/apps/:definitionId/activity` returns `ActivityEntry[]`:

```
ActivityEntry = { at (ISO), type, family?, detail?, thisDevice }
```

The events of the definition (they belong to its owner), newest first. Only these types are returned, each with an
allow-listed `detail` (the stored event detail is never passed on as is, and device ids are never returned):

| `type` | `detail` |
|---|---|
| `definition.published` | `{ version }` |
| `snapshot.resolved` | `{ version }` (the `family` is the top-level `family`) |
| `snapshot.fetched` | `{}` |
| `screen.opened` | `{ screen }` |
| `check.set` | `{ list, item, itemName?, done, day }`; `itemName` is the item's name in the published version, omitted when the item is no longer there |
| `value.set` | `{ store, item, itemName?, kind, value, optionLabel?, day, today? }`; `value` is the new count, option id or day, and `null` when cleared; `day` is the user's local day that changed (`""` for `date` items); `today` (absent for `date` items) is whether `day` is the user's today in their time zone when the list is read, so devices word it as "today" without guessing the time zone; `itemName` and `optionLabel` (the label of the option set) come from the published version and are omitted when they're no longer there |

`thisDevice` is `true` when the event came from the calling device and `false` otherwise, including events that have no
device. Push events are not returned: they carry no definition. An index on `events (definition_id, id)` backs the query.

## Screens (tap → full screen)

A definition may have `screens: Record<screenId, { title?, root, background? }>`. Any node may carry
`open: { screen, params? }`. The resolved snapshot keeps `open` (with resolved params); the device turns it into the deep
link built by `openUrl()` in `packages/schema/src/links.ts`:

```
widgfred://open?definition=<definitionId>&screen=<screenId>&params=<URL-encoded JSON>
```

- iOS: medium/large widgets wrap the node in `Link(destination:)`. **systemSmall and the Lock Screen sizes support only a
  whole-widget tap**, so the first `open` in tree order becomes `.widgetURL(...)` (the validator warns when there are several targets).
- The app opens the URL, calls `GET /v1/device/screens/...` and shows the screen as a mini app: it fills the whole app with
  no close button, like a standalone app (leaving the app ends it; the app icon opens the Widgfred host). A node
  with `open` inside a screen pushes the next screen (navigation stack).
- Screens are resolved like widgets, with `params` added to the scope: `{{ news.items[id = $$.params.id].title }}`.
  They are fetched when opened (always fresh) and not pushed.
- `ScrollView` is allowed only in screens. Publishing fails if any `open` targets a screen that doesn't exist.
- Publish validates each screen with the params of the first `open` that targets it (sample data); a screen that no
  widget opens gets a warning.

## Repeat (lists from data)

Authored `VStack`/`HStack`/`ScrollView` may have `repeat: { items: "{{ expr }}", as?: "item", limit?: n }`. The resolver
evaluates `items` (a single object counts as a one-item array; `undefined` as empty), takes the first `limit`, and for each
item resolves **all** authored `children` with `{ [as]: item, index }` added to the scope, concatenating the results. The
resolved node has no `repeat`. Nested repeats work; an inner `as` shadows an outer one.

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
`snapshot.fetched`, `snapshot.not_modified`, `screen.opened`, `device.paired`, `device.revoked`, `definition.published`,
`check.set` (detail `{ list, item, done, day }`), `value.set` (detail `{ store, item, kind, value, day }`).
`snapshot.fetched` after `push.sent` is how the PoC proves delivery (the end-to-end latency for H1).

## Data sources

| Ref | Params | Subscription keys | Output |
|---|---|---|---|
| `ds_bookings_today` | `hotelId` | `hotel:<hotelId>` | `{ hotel:{id,name}, count, checkIns, checkOuts, occupancy, revenue, revenueTarget, currency, byHour:[{label,n}], nextArrival?:{guest,room,at}, lastBooking?:{guest,at} }` |
| `ds_news_top` | `section` (only `top` in the PoC) | `news:<section>` | `{ source: "Widgfred Daily", items: [{ id, title, summary, body, author, section, publishedAt (ISO), readMinutes }] }` newest first, at most 20 |

## Web API sources (builder-defined)

Besides registered sources, a definition may contain web API sources written in the builder:

```json
{ "id": "weather",
  "http": { "url": "https://api.open-meteo.com/v1/forecast?latitude=40.42&longitude=-3.70&current=temperature_2m",
            "headers": { "Authorization": "Bearer {{ secrets.OPENWEATHER_KEY }}" },
            "transform": "{ 'temperature': current.temperature_2m }" },
  "sample": { "current": { "temperature_2m": 21.4 } } }
```

Schema limits (`HTTP_LIMITS`): `url` max 2000 chars and `http(s)://`; at most 20 headers, values max 1000 chars;
`transform` max 4000 chars. Only `GET`. `sample` is optional. A definition has at most 10 data sources (`MAX_DATA_SOURCES`),
registered and web API sources together.

All error messages below are fixed text: they never include a secret value, a resolved address or a socket error code.

**Request.** The API server makes the request; phones never do.
1. `url` and header values are templates. Their scope is `{ user, now }`: neither data from other sources nor secrets
   are in scope. In `url`, each `{{ }}` result is URL-encoded with `encodeURIComponent`. Header values are spliced as text.
2. **Secrets.** These come from server env vars: `WIDGFRED_SECRET_<NAME>=<value>` (at least 8 characters, otherwise the
   API refuses to start) plus a required `WIDGFRED_SECRET_<NAME>_HOSTS=<host>[,<host>…]`. `<NAME>` is `[A-Z0-9_]+` and
   must not end in `_HOSTS`. Plain `SECRET_*` variables (such as `SECRET_KEY_BASE`) are ignored.
   - A secret is used only as a whole binding, `{{ secrets.NAME }}` (whitespace inside the braces is fine), in `url` or in
     a header value, with any literal text around it (`Bearer {{ secrets.NAME }}`). Secrets are never in the expression
     scope: the other bindings are evaluated first with `{ user, now }`, then the secret values are spliced in (URL:
     `encodeURIComponent`; headers: as text).
   - A secret can't be part of the site address (`scheme://userinfo@host:port`): `https://{{secrets.K}}.example.com/`
     and `https://{{secrets.K}}/` are refused before anything is evaluated, with the fixed message "secrets can't be
     used in the site address; put them in the path, query or a header". (URL normalisation rewrites the host,
     lowercasing it or turning a number into an IPv4 address, which redaction could not match.) Put secrets in the
     path, the query or a header.
   - Any other expression that contains the identifier `secrets` (`$keys(secrets)`, `$uppercase(secrets.K)`,
     `secrets["K"]`, `$$.secrets`, a bare `secrets`) is an error before anything is evaluated, with the fixed message
     "`secrets` can only be used as a whole `{{ secrets.NAME }}` binding". An unknown name (`unknown secret "NAME"`) or a
     request host not listed in that secret's `_HOSTS` is also an error, worded `secret NAME can't be sent to host <host>`
     when the URL has no secret and its host is the author's literal text, and otherwise just `secret NAME isn't allowed
     for this site` (the resolved host is never printed when the URL holds a secret or a binding in its host).
     In every error case no request is sent.
   - Secret values never appear in definitions, issues, events, logs or test output. The result of every web API
     request is redacted before it is cached or enters a scope (preview, publish, device refresh, screens and the test
     endpoint alike): each occurrence of a secret value in the body, and in the output of `transform`, is replaced with
     `"‹secret›"`, also in its `encodeURIComponent` and `encodeURI` forms.
3. **Network guard.** Only `https:` is allowed. Every resolved address of the host (and of every redirect hop, max 3)
   must be public. Refused:
   - IPv4: 0/8, 10/8, 127/8, 100.64/10 (CGNAT), 169.254/16, 172.16/12, 192.0.0/24, 192.0.2/24, 192.168/16,
     198.18/15, 198.51.100/24, 203.0.113/24, 224/4 (multicast), 240/4 (reserved, includes 255.255.255.255)
   - IPv6 is an allowlist: only global unicast 2000::/3 is accepted, minus Teredo 2001::/32, documentation
     2001:db8::/32 and 3fff::/20, and 6to4 2002::/16. Everything else is refused, including loopback, unspecified,
     unique-local fc00::/7, link-local fe80::/10, multicast, NAT64 64:ff9b::/96 and 64:ff9b:1::/48, IPv4-mapped
     ::ffff:0:0/96 and the ::ffff:0:a.b.c.d form
   - `localhost` and `*.localhost` by name

   The check runs at connect time, so DNS rebinding can't bypass it. A name that resolves to a non-public address and a
   name that doesn't exist fail with the same message, `could not reach <hostname>: it doesn't resolve to a public
   address` (so internal names can't be enumerated); the address is not named. A URL with a literal IP fails with
   `blocked: <ip> is a private address`. Other connection errors are `could not connect to <hostname>`, without socket
   codes. Dev escape hatch: `HTTP_SOURCES_ALLOW_PRIVATE=1` also allows
   `http:` and private addresses (for a local API; tests use it). Optional `HTTP_SOURCES_ALLOWED_HOSTS=a.com,b.org`
   restricts requests to those hosts.
   **Redirects.** Up to 3, each hop checked again. When a redirect changes host (or port), every authored header is
   dropped and only `Accept` and `User-Agent` are sent on.
4. **Limits.** `SOURCE_TIMEOUT_MS` for the whole request (`timed out after N ms`), a 1 MB body max
   (`HTTP_SOURCE_MAX_BYTES`; `response larger than N bytes`), a 2xx status (`upstream answered N`), and a JSON body
   (`response is not JSON`). Headers sent: `Accept: application/json`, `User-Agent: widgfred-poc`, plus the authored ones.
5. **Cache.** Results are cached for `HTTP_SOURCE_TTL_SECONDS` (default 60), keyed by a sha256 of the resolved
   request, and concurrent identical requests are coalesced. The cache holds at most 100 entries (the oldest is
   evicted) and responses over 256 KB are returned but not cached.
6. **Transform.** `transform` is evaluated on the body with the same JSONata engine and limits as bindings, with the
   locale functions available. Its result is `scope[id]`. A failed transform is an error issue on
   `/dataSources/<i>/http/transform`.

**Sample mode.** If `sample` is present, it is used as the response body and still passes through `transform`.
Otherwise the request is made live. The builder saves `sample` from a test only if its JSON is at most 64 KB.

**Refresh.** Web APIs send no change signals, so these sources have no subscription keys. Widgets that use them update
when the device refreshes its timeline (`refresh.fallbackIntervalMinutes`). If a definition has a web API source and
`refresh.mode` is `push`, resolving adds a warning on `/refresh/mode`: "web API sources don't signal changes; this
widget updates every N minutes".

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/v1/builder/secrets` | | `[{ name, hosts: string[] }]` (never values) |
| POST | `/v1/builder/sources/test` | `{ id?: string, http: HttpRequest }` | `200 { ok: true, status, durationMs, body, bytes, output, issues }` or `200 { ok: false, issues }`; `400` if `http` fails the schema |

Test response fields:
- `body`: the parsed JSON response, redacted.
- `bytes`: the response size.
- `output`: the result after `transform`.
- `issues`: request errors, such as guard refusals, timeouts, non-2xx responses or invalid JSON (at path `/http/url`), and
  transform errors (at `/http/transform`).

Tests bypass the cache and use the demo user as `user`.

## Built-in lists (tracker sources)

A third kind of data source: a list of items authored in the definition, with per-user check-ins stored by the API (no web
app involved). It is made for habit trackers.

```json
{ "id": "habits", "tracker": { "days": 168, "items": [
  { "id": "run", "name": "Morning Run", "note": "5 km before breakfast", "icon": "check", "color": "#34C759" } ] } }
```

- Limits (`TRACKER_LIMITS` in `packages/schema`): at most 50 items; item `id` matches `/^[A-Za-z0-9_-]{1,64}$/` and is unique in
  the list; `name` is required (max 80 chars); `note` max 200; `icon` is a known icon name; `color` is a hex or semantic
  color; `days` is an integer 7–371 (default 168). The source `id` follows the usual source-id rule (an identifier).
- It resolves to (`habits` is the source id):
  ```json
  { "today": "2026-12-19", "items": [ { "id": "run", "name": "Morning Run", "note": "5 km before breakfast", "icon": "check",
      "color": "#34C759", "doneToday": true, "streak": 3, "total": 41, "days": [ { "date": "2026-07-06", "done": false } ] } ] }
  ```
  `note` is `""` when absent; `icon` and `color` are left out when absent.
- Days are the user's calendar days in `users.time_zone`; `today` is the user's date. The `days` series starts on the Monday
  on or before `today − days + 1` and ends today, so its length is between `days` and `days + 6`. Filled column by column in
  a 7-row grid it lines weekdays up, and only the last column may be partial.
- `total` is the number of done days **in that series**. `streak` is the number of consecutive done days ending today, or
  ending yesterday while today isn't done yet; it follows **all** stored check-ins, not just the series.
- Sample mode (`data: "sample"`, publish and sample previews) makes up check-ins deterministically from a hash of (item id,
  date), at about 60% done, relative to today. Live mode reads the user's stored check-ins (table `checkins(user_id,
  definition_id, list, item, day, created_at)`).
- A list has no subscription keys. Because `doneToday` and `check.done` change at midnight, every snapshot of a definition
  with a built-in list gets `nextRefresh` = the earlier of the fallback interval and the **next midnight in the user's time
  zone**. iOS can still reload up to ~15 minutes after midnight (WidgetCore's `Freshness` ignores a `nextRefresh` closer than
  5 minutes and clamps the inferred interval to at least 15 minutes); this lag is accepted.

### Check today (`check`)

Any authored node may carry `check: { list, item }` (the id of a built-in list source, and an item id, usually
`{{ item.id }}`). The resolver fills `done` with today's state of that item, so the resolved node carries
`check: { list, item, done }` (`done` is never authored). The device turns it into a button: a widget runs an App Intent that
POSTs `!done` to `POST /v1/device/checks`, a screen sends the request itself.

- `check` and `open` on the same node is an error. `list` must name a built-in list source of the definition, and `item` must
  be one of its items (publish checks this with sample data, at `<node path>/check`).
- A node with `check` is interactive but isn't an `open` target, so it doesn't trigger the systemSmall "only the first
  `open` is used" warning. systemSmall allows check buttons.

## Built-in values (store sources)

A fourth kind of data source: items authored in the definition (counters, one choice per day, a date), with per-user values
stored by the API (no web app involved). Made for counters, "days since" / countdowns and quick logs.

```json
{ "id": "v", "store": { "days": 35, "items": [
  { "id": "water", "name": "Glasses", "kind": "count", "goal": 8, "max": 20 },
  { "id": "mood", "name": "Mood", "kind": "choice", "options": [ { "id": "good", "label": "Good", "color": "#34C759" }, { "id": "bad", "label": "Bad" } ] },
  { "id": "smoke", "name": "Days since smoking", "kind": "date", "date": "2026-12-01" } ] } }
```

Item kinds: `count` (integer, daily: resets at the user's midnight; `goal?`, `max?` default 9999), `choice` (one option per
day, 2–10 options), `date` (one stored day, not daily; `date?` is the default when nothing is stored). It resolves to
`{ today, items: [...], get: { <itemId>: item } }` (a resolved example, `days: 7`, 3 of a goal of 8 today and 8 yesterday):

```json
{ "id": "water", "name": "Glasses", "note": "", "kind": "count", "goal": 8, "value": 3, "done": false, "streak": 1,
  "total": 11, "days": [ { "date": "2026-12-18", "value": 8 }, { "date": "2026-12-19", "value": 3 } ] }
```

- Every item carries its authored fields (`note` is `""` when absent) plus: `count` → `value` (today, 0 when none), `done`
  (`value ≥ goal`, false without a goal), `streak` (days in a row up to today, or up to yesterday while today is below its
  target, whose value reached the goal, or was > 0 without a goal; follows all stored days), `total` (sum over `days`),
  `days: [{ date, value }]`; `choice` → `value` (option id or `null`), `option` (`{ id, label, icon?, color? }` or `null`),
  `days: [{ date, value, color? }]`; `date` → `value` (stored day, else the authored `date`, else `null`), `daysSince`
  (`today − value`, present when `value ≤ today`) and `daysUntil` (`value − today`, present when `value ≥ today`).
- `days` is the history length (7–371, default 35): exactly that many days ending today, oldest first.
- Values are stored per (user, definition, store, item, day) in `store_values` (day `""` for `date` items). After a republish
  they are read through the current item: a value that doesn't fit its kind is ignored, an option that's gone resolves as
  `null`, counts are clamped to the current `max`, and removed items are ignored (also in the hub's Data).
- Sample mode makes up values from a hash of (item id, date); live mode reads the stored ones.
- Like trackers, a definition with a store gets `nextRefresh` = the earlier of the fallback interval and the next midnight in
  the user's time zone.

### Change a value (`change`)

Any authored node may carry `change: { store, item, add? | set? | today? }`: `store` is a store source id, `item` an item id
(usually `{{ item.id }}`), and exactly one of `add` (a non-zero integer, `count`), `set` (an option id for `choice`, or `null` to
clear a `choice` or `date`) or `today: true` (`date`). A node can't have more than one of `open`, `check` and `change`.
Publish checks that `store` is a store source, that a literal `item` exists and that the operation fits its kind
(`<node path>/change`); a bound `item` that doesn't exist or doesn't fit the operation is a resolve issue at the same path.

The resolver fills what devices need (they never see the definition). A resolved `change`:

```json
{ "store": "v", "item": "water", "add": 1, "op": "add", "value": 3, "kind": "count", "itemName": "Glasses", "goal": 8,
  "label": "Add 1 to Glasses, 3 of 8" }
{ "store": "v", "item": "mood", "set": "good", "op": "set", "value": "bad", "kind": "choice", "itemName": "Mood",
  "optionLabel": "Good", "label": "Log Good for Mood" }
{ "store": "v", "item": "mood", "set": null, "op": "clear", "value": "bad", "kind": "choice", "itemName": "Mood", "label": "Clear Mood" }
{ "store": "v", "item": "smoke", "today": true, "op": "today", "value": "2026-12-10", "kind": "date", "itemName": "Days since smoking",
  "label": "Reset Days since smoking" }
```

Devices read the operation only from `op` (`add`, `set`, `clear`, `today`) plus `add` or `set`; `clear` is an authored
`set: null`. `value` is the current value (number, option id, day or `null`), `goal` only for a `count` with a goal. Labels:
"Add 2 to Glasses, 3" (no goal), "Remove 1 from Glasses, 3 of 8", "Log Good for Mood", "Clear Mood", "Reset Days since smoking",
"Clear Days since smoking". A `change` in a hidden node is dropped from the snapshot.

### `POST /v1/device/values`

`{ definitionId, store, item, add? | set? | today?, requestId? }` → `200 { value, day }`: the item's value after the change and
the local day it is stored under (`""` for `date` items; a cleared `date` answers its authored date, or `null`).

- Exactly one of `add` (a non-zero safe integer), `set` (an option id, or an explicit JSON `null` meaning clear) or `today: true`.
  **A clear must be sent as the literal `"set": null`**: a body with no operation, or with several, is `400 invalid_body`, never
  a clear. `store`, `item`, option ids and `requestId` match `/^[A-Za-z0-9_-]{1,64}$/`.
- `404 not_found` when the definition isn't published or isn't the device user's, or has no such store or item. `400
  invalid_change` when the operation doesn't fit the kind or the option doesn't exist. `400 invalid_body` for a malformed body.
- `count` values are clamped to 0…`max`; a count that reaches 0 has its row removed. A change that leaves the stored value as
  it was (a clamped add, the current option, a clear with no stored row, `today` when already today) is a no-op: no event, no
  refresh, no push.
- `requestId` is scoped per (user, definition) and kept 24 h in `store_requests` (older ones are pruned on write). It is looked
  up and recorded inside the serialized section; a reused id is a no-op that answers the current value of the item recorded
  with it, whatever the new body says (it is looked up before the store, item and operation are checked, so a retry still
  answers after a republish removed its item). `add` isn't idempotent, so clients send a fresh `requestId` per tap and reuse it on retry.
- Check-ins and value changes of one (user, definition) share one queue, so their snapshot refreshes never overlap.
- A real change logs `value.set` (`{ store, item, kind, value, day }`), re-resolves the user's snapshots before answering and
  schedules pushes for the families that changed.

## Offline taps and undo

Phones save taps made without a connection and send them later, so a tap carries the day it was made and an id, and every
recorded tap can be undone for 15 minutes.

**Variants.** Resolved widget and screen snapshots carry `day` (the user's local day they were resolved for, profile time zone),
`timeZone` (the profile's IANA zone) and `variants: { "<key>": { root } }`: the resolved root after applying one tap once. Each
`change` and `check` whose tap would change the stored value gets `variant: "<key>"` on its resolved action. The key is the first
12 hex characters of sha256 over `change:<store>/<item>/<op>/<add or set or empty>` or `check:<list>/<item>/<done the tap sets>`
(resolved item id), so the same action has the same key in every family and screen. At most 8 variants per snapshot (the first
8 distinct keys in depth-first order); no-op taps (a clamped add, the current option, a check already in that state) get none.
Variant roots carry no variants and are resolved with no side effects. Only live snapshots carry variants (not builder
previews with sample data). The snapshot `hash` (ETag) covers `variants`, `day` and `timeZone`, so a new day always gives a new hash.

**Tap day.** `POST /v1/device/values` and `/checks` accept `day` (`YYYY-MM-DD`): the day the phone took the tap in the profile's
time zone (read from the snapshot's `timeZone`). Daily items are written on that day, and a date item's `today` sets that date.
`day` must be the user's today or yesterday, else `400 too_late`. Without `day` the server's today is used.

**Request ids.** Check-ins accept `requestId` like value changes; both are kept 24 h in `store_requests` with their kind. A reused
id of the same kind answers the item's state on the recorded day and changes nothing; a reused id of the other kind is
`409 request_conflict`.

**`POST /v1/device/undo`** `{ definitionId, requestId }`:
- Puts back the value from before the request if the item still has the value the request left, else `409 changed_since`.
  An undo whose item a republish removed is `409 changed_since` too.
- Works up to 15 minutes after the request, then `409 too_late`. Undoing twice, or undoing a request that changed nothing, is a
  no-op `200`.
- An unknown or expired `requestId` is `404 not_found` and leaves a marker for 24 h (at most 100 live markers per user and
  definition; beyond that no marker is left): the same undo again is `404`, and a value or
  check tap that arrives later with that id answers `200` with its item's current state and changes nothing (the tap was undone
  before it arrived).
- The `200` body has the shape of the original endpoint, on the request's recorded day: `{ value, day }` or `{ done, day }`.
- A real undo logs `value.set` / `check.set` with `undo: true` (passed on in Activity as `detail.undo`), re-resolves the snapshots
  and pushes, in the same (user, definition) queue as taps.
- A retry of a request whose item a republish removed answers `{ value: null, day }`.

## Heatmap node

`{ type: "Heatmap", values, rows?, color?, emptyColor?, shape?, spacing? }`: a grid of cells, e.g. a habit's
`{{ item.days.done }}`.

| Prop | Meaning |
|---|---|
| `values` | Array of numbers or booleans, oldest first (a truthy value is a done cell), at most 400. A binding that resolves to a single value is wrapped in an array |
| `rows` | Integer 1–14, default 7 |
| `color` | Color of done cells |
| `emptyColor` | Color of the other cells; default: `color` at 15% opacity |
| `shape` | `"circle"` or `"square"` (default `"square"`) |
| `spacing` | Gap between cells, 0–8 |

Cells fill column by column, at the largest size that fits the available width and height. Like every node it accepts the
common props, including `check`.

## Bindings

Any string prop in an authored node may contain `{{ JSONata }}`.
- A string that is exactly one `{{ expr }}` takes the **raw** value (number, boolean, array…).
- Otherwise each `{{ expr }}` is converted to a string and spliced into the text.
- `undefined` results drop the prop. Chart `data` that resolves to a single object, and Heatmap `values` that resolve to a
  single value, are wrapped in an array.
- Scope: `{ user: { id, name, locale, timeZone, defaultHotel }, now: ISO, <dataSource.id>: <source output> }`.
- Custom functions, formatted with the user's locale: `$number(n, digits?)`, `$currency(n, code)`, `$percent(n)`,
  `$compact(n)` (1.2K), `$date(iso, style?)` with style `short|medium|long`, `$time(iso)`.
- Each expression is limited to 1 s of wall-clock time and a recursion depth of 100. Evaluations run one at a
  time in the process, so each timebox measures only its own expression. The limit stops runaway loops; it is not
  a latency target (expressions normally take well under 1 ms).
