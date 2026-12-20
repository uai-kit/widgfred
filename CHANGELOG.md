# Changelog

What changed, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
widgfred has no releases yet: everything is on `main`.

## [Unreleased]

### Added

- Lock Screen widgets: round, rectangle and one-line sizes, designed in the builder (tinted preview, ready-made
  layouts, a soft backdrop switch), with + and check buttons on the Lock Screen. Water, Days since, Mood and Habit
  tracker have Lock Screen sizes.
- Offline taps with Undo: taps made without a connection are saved on the phone and sent later,
  the widget shows the result right away ("Not synced"), and every tap can be undone for a
  moment ([#10](https://github.com/uai-kit/widgfred/pull/10)).
- Counters, countdowns and quick logs: built-in values and a "Change a value" button
  ([#9](https://github.com/uai-kit/widgfred/pull/9)).
- widgfred as the hub of mini apps: an Apps list, turning apps on and off, activity, Home Screen
  icons ([#8](https://github.com/uai-kit/widgfred/pull/8)).
- Widget taps open a standalone mini app ([#5](https://github.com/uai-kit/widgfred/pull/5)).
- Habit tracker: built-in lists, "Check today" and a heatmap
  ([#4](https://github.com/uai-kit/widgfred/pull/4)).
- A List component and "Show as list" in the builder ([#3](https://github.com/uai-kit/widgfred/pull/3)).
- Web API data sources, with server-side secrets and private-address blocking
  ([#2](https://github.com/uai-kit/widgfred/pull/2)).
- The widget platform proof of concept: builder, API, iOS app and widget extension, screens
  ([#1](https://github.com/uai-kit/widgfred/pull/1)).
- MIT license, contributing guide, security policy, and security checks in CI.

### Fixed

- No flash of the hub before a mini app opened from a widget
  ([#6](https://github.com/uai-kit/widgfred/pull/6)).
