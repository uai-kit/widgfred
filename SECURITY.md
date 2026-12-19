# Security

## Reporting a vulnerability

Please don't open a public issue. Report it privately through
[GitHub's private vulnerability reporting](https://github.com/uai-kit/widgfred/security/advisories/new),
with what you found, how to reproduce it, and what it lets an attacker do. You'll get a reply as
soon as possible, and credit in the fix if you want it.

## What matters most

widgfred is a proof of concept and only the latest `main` gets fixes. These are the boundaries
we care about most:

- **Paired devices.** A phone pairs with a one-time code (the only device call without a token) and
  then holds a device token. A token
  only reads and changes its own user's published widgets, and a revoked token is refused (the
  phone then wipes its local data). Reaching another user's data, or using a revoked token, is
  a vulnerability.
- **The builder API.** In this proof of concept the builder has no login: everything acts as one
  demo user. Run the API only where you trust everyone who can reach it (your own machine or
  network). The service token (`SERVICE_TOKEN`) guards the mock web app, and its development
  default must never be used on a server anyone else can reach. Missing builder auth is a known
  limit, not a report.
- **Web data sources.** A widget can load data from a web API. By default the server only calls
  `https:` addresses, refuses private, loopback and link-local addresses (checked again at connect
  time, and after each redirect), caps redirects, time and size. `HTTP_SOURCES_ALLOW_PRIVATE=1`
  turns the address and `https:` rules off for local development; it is off unless set, and
  `HTTP_SOURCES_ALLOWED_HOSTS` can narrow sources to a list of hosts. Secrets are referenced as
  `{{ secrets.NAME }}`, are sent only to the hosts listed for them
  (`WIDGFRED_SECRET_<NAME>_HOSTS`), and never reach the builder or the phone. A way around any of
  these is a vulnerability.
- **Data expressions.** Bindings are JSONata expressions run on the server with a time limit
  and a recursion limit. Escaping them, or making the server hang, is a vulnerability.
- **Links.** Widgets and mini-app screens open `widgfred://open?…` links and web pages the
  widget author chose. Any app or page can open a `widgfred://` link, so a link may only open a
  screen of a paired widget, never change data. A `widgfred://pair?code=…&api=…` link only fills
  in the pairing form: the person still presses "Pair this device", with the server address shown in the form. Pairing or
  changing data from a link alone is a vulnerability.
- **Keys.** APNs keys (`*.p8`), `.env` files and `ios/Config.local.xcconfig` stay out of the
  repository; the history is scanned for secrets on every pull request.
