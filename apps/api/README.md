# @widgfred/api

Backend of the widgfred PoC: widget registry, data resolver, snapshot store, event ingest, push dispatcher,
and a mock "web app" that stands in for the product that owns the data. The HTTP contract is
[`docs/api.md`](../../docs/api.md); shared types, Zod schemas and templates come from `@widgfred/schema`.

TypeScript, ESM, Node >= 22.13, [Hono](https://hono.dev), `node:sqlite`, JSONata, `jose`.

## Run

```sh
npm run dev:api                 # from the repo root: tsx watch, http://localhost:8787
npm run demo:booking            # creates a booking in the mock web app -> webhook -> re-resolve -> push
npm run demo:news               # publishes a story in the mock news feed -> news.published webhook -> re-resolve -> push
npm test -w @widgfred/api       # vitest (or `npx vitest run apps/api` from the root)
npm run typecheck -w @widgfred/api
```

Copy `.env.example` to `.env` to override the defaults. Without `APNS_*` the dispatcher uses the **log
transport** (`push.sent` with `transport: "log"`), so the whole pipeline can be shown without an Apple account.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | HTTP port |
| `PUBLIC_API_URL` | `http://localhost:8787` | Used in `pairUrl` and as the webhook target of the mock web app |
| `DB_PATH` | `apps/api/data/widgfred.db` | SQLite file (`:memory:` in tests) |
| `WEBHOOK_SECRET` | `dev-webhook-secret` | HMAC key for `X-Widgfred-Signature` |
| `SERVICE_TOKEN` | `dev-service-token` | Credential the resolver presents to the web app |
| `WEB_APP_URL` | `${PUBLIC_API_URL}/mock-webapp` | Base URL of the web app that data sources call |
| `PUSH_MIN_INTERVAL_SECONDS` | `10` | At most one push per device per window |
| `APNS_KEY_PATH`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID` | unset | All four enable the real APNs transport |
| `WIDGFRED_SECRET_<NAME>`, `WIDGFRED_SECRET_<NAME>_HOSTS` | unset | A credential (min. 8 characters) for web API sources and the hosts it may be sent to (see below). Plain `SECRET_*` is ignored |
| `HTTP_SOURCES_ALLOW_PRIVATE` | unset | `1` allows `http:` and private addresses for web API sources (local development only) |
| `HTTP_SOURCES_ALLOWED_HOSTS` | unset | Comma-separated hostnames; when set, web API sources may only call these |
| `HTTP_SOURCE_MAX_BYTES` | `1000000` | Response body cap for one web API request |
| `HTTP_SOURCE_TTL_SECONDS` | `60` | How long a web API response is cached |

## Modules

```
src/
  main.ts            starts @hono/node-server; adds CORS for the builder (http://localhost:5173)
  app.ts             createApp(deps): wires routes; every external edge is injectable (clock, fetch, transport, webhook sender)
  config.ts          environment -> Config
  db.ts              all SQL: schema migration, demo-user seed, typed functions (users, definitions, versions,
                     pairing codes, devices, push tokens, instances, snapshots, event log)
  events.ts          event-log writer used by every stage
  http.ts            HttpError, JSON body parsing, Zod issue -> ValidationIssue
  webhook.ts         HMAC sign/verify (timing-safe) and the real HTTP webhook sender
  mockWebApp.ts      /mock-webapp: seeded hotel data, service-token + acting-user checks, sends signed webhooks
  routes/            builder.ts, device.ts (Bearer auth middleware, ETag snapshots), events.ts (webhook ingest)
  services/
    definitions.ts   draft CRUD, publish (schema + sample-data validation, 422), versions, rollback
    devices.ts       pairing codes (hashed, 5 min, single use), pairing, device auth, revoke
    snapshots.ts     re-resolve + store + diff by hash; the snapshot a device should render
    pipeline.ts      webhook -> affected definitions -> re-resolve -> notify devices
  sources/           DataSource interface, ds_bookings_today and ds_news_top, TTL cache + request coalescing;
                     http.ts (web API sources: templates, secrets, cache), safeFetch.ts (guarded client), secrets.ts
  resolver/          bindings.ts (JSONata evaluator + `{{ }}` walker), formatters.ts (Intl), index.ts (snapshots)
  push/              dispatcher.ts (per-device debounce), apns.ts (HTTP/2 + ES256 JWT), transport.ts (log transport)
scripts/demo-booking.ts, scripts/demo-news.ts
test/                vitest, in-process, one in-memory database per test
```

## Design notes

**Acting user.** `ds_bookings_today` calls the web app over real HTTP with `Authorization: Bearer SERVICE_TOKEN`
(who we are) and `X-Acting-User: <userId>` (on whose behalf). The mock web app enforces both, and checks the acting
user's access to the hotel. Devices never hold upstream credentials.

**Bindings** (`resolver/bindings.ts`). A string that is exactly one `{{ expr }}` keeps the raw value; otherwise
expressions are spliced into the text. `undefined` drops the prop. A failing expression becomes a `ValidationIssue`
with a path and never fails the request. Limits use JSONata's own `timeout: 1000` and `stack: 100` options; the
timebox is wall-clock, so evaluations run one at a time process-wide (otherwise interleaved awaits spend each other's
budget) and the limit is a runaway guard, not a latency target. Known PoC gap: one slow built-in call (e.g. a huge
`$sort`) isn't interrupted and blocks other requests while it runs. JSONata
checks them each time it enters an AST node, so a runaway loop is stopped even though evaluation is async (a
`Promise.race` timer could never fire while the loop starves the event loop). JSONata trampolines tail calls, so
only non-tail recursion reaches the depth limit; endless tail loops end at the timeout instead.
Custom functions (`$number`, `$currency`, `$percent`, `$compact`, `$date`, `$time`) format with the **user's**
locale and time zone. `$number` replaces JSONata's built-in string-to-number `$number`.

**Repeat** (`bindings.ts`). Authored `VStack`/`HStack`/`ScrollView` with `repeat: { items, as?, limit? }` are expanded by
the same walker: `items` is evaluated, each of the first `limit` items (a single object counts as one, `undefined` as
none) resolves *all* children with `{ [as]: item, index }` added to the scope, and `repeat` is stripped. A failing
`items` expression is an error issue at `.../repeat/items` and yields no children. `open.params` resolve like any
prop; `open.screen` stays literal.

**Screens** (`resolver/index.ts`). `definition.screens` resolve like families with `params` at the scope root
(`$$.params.id`), producing a `ScreenSnapshot` (hash = sha256 of `canonicalJson({ title, root, background })`)
validated with `validateResolvedScreen`. Every place that validates families also passes the screen ids, so an
`open` to a missing screen is an error (publish answers 422). Preview and publish resolve every screen with
`screenParams[id]`, else the params of the first `open` targeting it (small, medium, large), else `{}`; a screen no
widget opens gets a warning. Devices fetch screens on tap via `GET /v1/device/screens/:definitionId/:screen?params=`
(always live, never stored or pushed) and the call is logged as `screen.opened`.

**News.** `ds_news_top` (`section` param, key `news:<section>`) calls `GET /mock-webapp/api/news/:section` with the
service token and acting user, like bookings. The mock keeps ~8 seeded stories (newest first, max 20);
`POST /mock-webapp/api/news/:section` adds one on top and sends a signed `news.published` webhook, which
`POST /v1/builder/demo/news` (and `npm run demo:news`) triggers. The `tpl_news_reader` template uses both.

**Snapshots** are stored per (user, definition, family), tagged with the version, and shared by that user's
devices. Hash = sha256 of `canonicalJson({ root, background, fullBleed })`, so `generatedAt`/`nextRefresh` never
cause a push. A snapshot past its `nextRefresh` is re-resolved on fetch, so a device never loops on an expired date.
A failed source keeps the previous snapshot instead of publishing blanks.

**Event pipeline.** `POST /v1/events` verifies the HMAC over the raw body, invalidates cached source data for the
event's keys (otherwise the 5 s TTL would serve the old numbers), finds the definitions whose sources produce a
matching subscription key for each user, re-resolves, diffs by hash (`snapshot.resolved` vs `snapshot.unchanged`)
and asks the dispatcher for a push only for changed families.

**Push dispatch.** Per device: the first change is pushed right away; further changes inside the
`PUSH_MIN_INTERVAL_SECONDS` window share one trailing push (latest state wins, the device fetches the newest
snapshot anyway). A device with a `widget` token gets the widget push (iOS 26+); otherwise the silent push goes to
its `apns` token. `Unregistered`/`BadDeviceToken` delete the token. Every attempt is in the event log, and
`snapshot.fetched` after `push.sent` is how the builder shows push-to-fetch latency.

**Web API sources and secrets** (`sources/http.ts`, `safeFetch.ts`, `secrets.ts`). A definition can call a JSON API
without an engineer registering a source: `{ id, http: { url, headers?, transform? }, sample? }` (contract in
[`docs/api.md`](../../docs/api.md)). The API server makes the request, never the phone. Credentials stay on the server:

```sh
# apps/api/.env: a secret needs the hosts it may be sent to; without _HOSTS (or with a value under 8 characters) the API refuses to start
WIDGFRED_SECRET_OPENWEATHER_KEY=abc12345
WIDGFRED_SECRET_OPENWEATHER_KEY_HOSTS=api.openweathermap.org
```

The builder lists names and hosts (`GET /v1/builder/secrets`, never values) and a definition uses
`Authorization: Bearer {{ secrets.OPENWEATHER_KEY }}` in a header or URL. Secrets are never in the JSONata scope: only a
whole `{{ secrets.NAME }}` binding is accepted (whitespace inside the braces is fine); the other bindings are evaluated
with `{ user, now }` and the secret values are spliced in afterwards. Any other expression that contains `secrets`
(`$uppercase(secrets.K)`, `secrets["X"]`, `$keys(secrets)`, `$$.secrets`, a bare `secrets`) is an error with a fixed
message, as are an unknown name or a request host that isn't in the secret's `_HOSTS`, and a secret anywhere in the
site address (`scheme://userinfo@host:port`; put it in the path, query or a header: URL normalisation would rewrite the
host past redaction). The host check never prints the resolved host when the URL holds a secret. In all those cases no
request is sent. A name that doesn't resolve and one that resolves to a private address give the same message. Values never appear in issues, events, logs or cache keys, and every web API result (body and `transform` output) is
redacted before it is cached or enters a scope, on every path (preview, publish, device refresh, screens, test endpoint):
each occurrence of a value, also in its `encodeURIComponent`/`encodeURI` form, becomes `‹secret›`.

The network guard runs in the HTTP client itself (`node:https`, no dependencies): `https:` only; the `lookup` hook resolves
every address at connect time and refuses non-public ranges (IPv4 private, loopback, link-local, CGNAT, documentation,
benchmarking, multicast and reserved; IPv6 accepts only global unicast 2000::/3 minus Teredo, documentation and 6to4;
also for IP literals and `localhost`), so DNS rebinding can't get around it. Errors name the host the user typed, never
the resolved address or a socket code. Up to 3 redirects are followed and each hop is checked again; when the host
changes, every authored header is dropped (only `Accept`/`User-Agent` go on). The request has an overall timeout
(`SOURCE_TIMEOUT_MS`), a body cap enforced while streaming, a 2xx requirement and a JSON parse. Results are cached by a
hash of the resolved request (at most 100 entries, bodies over 256 KB are not kept) and concurrent identical requests
share one call. For a local API in development set `HTTP_SOURCES_ALLOW_PRIVATE=1`; the tests do this against a local server.
These sources send no change signals, so they have no subscription keys and a `push` widget gets a warning.

**Rollback** republishes the old content as version n+1 and also makes it the draft, so the next publish does not
silently undo it.

## From PoC to MVP

| PoC | MVP |
|---|---|
| `node:sqlite` file, SQL in `db.ts` | Postgres; `db.ts` is the only module to replace |
| In-process debounce timers (lost on restart) | Graphile Worker jobs with a `job_key` per device: scheduling again with the same key replaces `run_at`, which gives the same debounce durably and across several API instances |
| Event ingest re-resolves inline, subscription index computed on demand | Ingest enqueues a job; the index is materialised per (user, definition) at publish time |
| `SERVICE_TOKEN` + `X-Acting-User` | OAuth token exchange (RFC 8693): the resolver swaps the user's session for a scoped, delegated token per call |
| Builder has no auth, one demo user | The web app's SSO, multi-tenant users and orgs |
| Per-source TTL cache in memory | Shared cache (Redis) so replicas also coalesce upstream calls |
| Pairing code + random bearer token | Secure Enclave key pair, short-lived access tokens minted from a rotating refresh token |
