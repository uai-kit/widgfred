# Roadmap

Where widgfred is going. It is a proof of concept: the goal is to learn what a widget platform
needs before building the real one ([docs/mvp-plan.md](docs/mvp-plan.md)). What already changed is
in [CHANGELOG.md](CHANGELOG.md).

## Works today

- The builder: templates, layer tree, properties, JSON view, previews at real sizes, publishing
  with checks and versions.
- Data from web APIs and from built-in lists, counters, choices and dates.
- Home Screen widgets (small, medium, large) with buttons, offline taps and Undo.
- Lock Screen widgets (round, rectangle, one line), designed in the builder, with buttons in round and rectangle.
- Full-screen mini apps opened from a widget, and the app as a hub of them.
- Pairing a phone with a code or a QR code; refresh on a schedule, or by push with an Apple
  Developer account.

## Next

| | Theme |
|---|---|
| **Reminders** | Reminders on the phone for habits and counters, so a widget can nudge you at the right time |
| **iOS 26 widget push** | Widgets updated straight from the server; needs Xcode 26 and a paid account to build and measure |

## Left out on purpose

These keep the repository a one-command clone. Each maps to a choice in the MVP plan.

| Proof of concept | MVP |
|---|---|
| `node:sqlite`, in-process debounce timers | Postgres and a job queue |
| One demo user, no builder login | The web app's sign-in |
| A mock web app inside the API process | The real web app, with OAuth |
| An opaque device token in the Keychain | A Secure Enclave key and signed requests |
| No images in widgets (`AsyncImage` doesn't work in widgets) | A server-side image proxy |

The roadmap changes as the project does; [issues](https://github.com/uai-kit/widgfred/issues) are
the place to ask for something.
