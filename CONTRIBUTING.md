# Contributing to widgfred

widgfred is a personal project. Issues are welcome; pull requests from outside are not accepted
(the repository only lets collaborators open them). If you have a fix in mind, describe it in an
issue, with the code if it helps, and it can land from there. Issues and discussion here follow
the [Code of Conduct](CODE_OF_CONDUCT.md).

## Filing an issue

- **A bug?** Use the bug report form. Include the smallest steps that show it, the commit
  (`git rev-parse --short HEAD`), and where it happened: the iOS version and device (or
  simulator) for the app and widgets, the browser for the builder.
- **A widget part, data source or template you need?** Use the feature request form, and say
  what you are building and where widgfred gets in the way.
- **A security problem?** Never in a public issue: see [SECURITY.md](SECURITY.md).

## Building it locally

You need Node 22.13 or later (CI runs Node 24) and npm. For the iPhone app and widgets you also
need macOS, Xcode 16 and [XcodeGen](https://github.com/yonaskolb/XcodeGen).

```sh
npm install
npm run dev          # API on :8787 and the builder on :5173
```

For the iOS app, copy `ios/Config.local.xcconfig.example` to `ios/Config.local.xcconfig`, put
your own signing team in it, then:

```sh
cd ios
make generate        # creates the Xcode project (close Xcode first)
make build-sim       # builds the app and the widget extension for the simulator
```

[ios/README.md](ios/README.md) covers pairing a phone, the free-account limits and push.

## What CI runs

```sh
npm run typecheck
npm test
npm run build
cd ios/WidgetCore && swift test
cd ios && make generate && make build-sim
```

A security workflow also runs `npm audit`, a secret scan over the whole history (gitleaks) and
a check of the workflows themselves (zizmor).

## Conventions

- New behaviour comes with a test that fails without it.
- The widget format lives in `packages/schema`: the API, the builder and the iOS app all read it,
  so a change there is a change to all three. `docs/api.md` describes the HTTP API.
- Words people see are plain: no jargon in the builder or on the phone.
- Commits follow `type(scope): summary` (`feat`, `fix`, `docs`, `chore`, …).
