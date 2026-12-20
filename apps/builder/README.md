# @widgfred/builder

The web builder of the widgfred PoC: a non-engineer can start from a template, edit a widget visually, see it at every
size, publish it, pair a phone, and watch an update travel from a data change to the phone.

Vite 8 · React 19 · TypeScript. No router or CSS framework: simple state/hash navigation and one stylesheet
(`src/styles.css`, CSS variables, light theme). It codes against the HTTP contract in [`docs/api.md`](../../docs/api.md)
and imports types, colors, device sizes and icons from `@widgfred/schema`.

## Run

```bash
npm run dev            # from the repo root: API on :8787 and the builder on :5173
# or only the builder (the API must already run on :8787):
npm run dev:builder
```

Open <http://localhost:5173>. The dev server proxies `/v1` and `/mock-webapp` to `http://localhost:8787`, so the app
only calls relative URLs.

```bash
npm run build --workspace @widgfred/builder      # production build into apps/builder/dist
npx tsc -p apps/builder/tsconfig.json            # typecheck
npx vitest run apps/builder                      # tests (node environment, no DOM)
```

## What is in it

| Page | What you can do |
|---|---|
| **Widgets** | List of widgets (draft or published version). **New widget** opens a gallery of templates, each a live mini preview rendered from sample data, plus **Blank**. |
| **Editor** | Layer tree · preview canvas · property panel (see below). Autosave after 1 s, **Publish**, version history with **Roll back**. |
| **Devices** | **Add device** shows a QR code, the 8-character code, a countdown and the API URL to type in the app; the dialog confirms when the phone pairs. Table with token and push health, **Unpair**. Polls every 5 s. |
| **Activity** | Event timeline (polls every 3 s), device filter, type badges, measured `push → fetch` latency, and big **Simulate a booking** / **Publish a news story** buttons. `screen.opened` events show the screen name. |

### The editor

- **Layers (left).** Select a node, **Add** from a palette (a node is added inside a selected Column/Row/Layers, or after any other
  node), move up/down, duplicate, delete. Containers start with one child so they are visible. **Add → Data → List** opens *Add a list*:
  pick a list from the data (or type an expression), how many to show (widgets start at 5, screens at All), which fields a row shows
  (Title, Detail, Value, suggested from the first item), what to call each item (`item`, or `item2` inside another repeat), with a small
  sketch of the first rows. It inserts a Column that repeats one row (`lib/listNode.ts`). Without a list it explains where to add data.
- **Canvas (center).** Family tabs in two groups, Home Screen (Small/Medium/Large) and Lock Screen (Round/Rectangle/One line),
  with **Add size**: a Home Screen size copies another one; a Lock Screen size starts from a ready-made layout (a gauge, an icon
  with a title and value, an icon and text). Lock Screen sizes preview in one tint on a dark wallpaper, because that is how the
  Lock Screen shows them; One line offers only an Icon and a Text. **Soft backdrop** in Data & settings turns the system's
  backdrop behind Round and Rectangle on or off (`lockScreenBackground`). Reference device, light/dark,
  sample/live data, 1×/2×, this size / all sizes, "Show privacy" debug outlines. Click a node in the preview to select it; click a
  check under the canvas to jump to its layer. Re-resolves through `POST /v1/builder/preview` 300 ms after the last edit.
- **Properties (right).** A form generated per node type: text and number inputs that take `{{ bindings }}`, selects for enums, color picker
  (semantic names, hex, light/dark pair, gradient), icon grid, toggles, padding and frame editors. Every field has a **bind** button
  that lists the fields of the preview `scope` (`bookings.count`, `bookings.nextArrival.guest`, …) and inserts `{{ path }}`.
- **Screens (tap → full screen).** Next to the size tabs, **Screens** lists the definition's screens: **Add screen** (the id must be an
  identifier; the new screen is a padded scrolling column with one text), rename (updates every layer that opens it) and delete (warns
  when layers open it). Selecting a screen edits its tree with the same layer tree, property panel and JSON view (paths look like
  `/screens/article/root/children/1`); the *Screen* section holds its title (bindable) and background. The palette adds **Scrolling column**
  (ScrollView) only while editing a screen.
  - **On tap** (every layer): *Nothing* or *Open screen* + a screen picker + name/value params. Values take `{{ bindings }}` through the
    usual bind picker; inside a screen the picker also offers `params.<name>`.
  - **Repeat for each** (Column, Row, Scrolling column), shown at the top of the panel as a call to action ("Repeat for each item in a list")
    or, once set, as a summary ("Repeats for each item in result.data.items (max 5)"); the layer tree labels it `List · <items>`. It holds: items binding (the picker lists only arrays when the data is known), the name
    to call each one (default `item`) and a maximum. The picker of every layer inside then offers `item.<field>` (fields come from the
    first element of the list in the preview scope) and `index`.
  - **Preview.** A screen renders in an iPhone-sized frame (the device's `screen` size, scaled to fit) with a status bar, a navigation
    bar (resolved title, back, ✕) and `preview.screens[id]`. The **Select / Interact** toggle decides what a click does: *Select* (default)
    picks a layer; *Interact* follows `open` like on the phone, so tapping a headline in the widget opens the article with those params
    (sent as `screenParams` to `POST /v1/builder/preview`), and tapping a node with `open` inside a screen pushes the next screen
    (back button). Small widgets show a note: they open one screen for the whole widget.
- **Data & settings.** Name, description, a compact **Data** list (one row per source: icon, binding name, host or source title, chips such as
  *sample saved* or *needs attention* from the last preview's issues; click a row to edit), **Add data source** (disabled at 10 with the reason),
  and the refresh policy. Adding and editing happen in a modal, never inline.
- **App section.** At the top of **Data & settings**, *App* sets how the definition shows up as a mini app in Widgfred and on the Home Screen
  (`app` in the definition): an **Icon** (the same picker as the Icon layer, from the icon set), a **Color** (a name like *accent* or a hex; no
  light/dark pairs or gradients) and the **Main screen** (*None* by default, or one of the screen ids: the screen the app opens on from its Home Screen icon or the Open button; without one the app has no main view).
  A small tile previews the icon on its color (the first letter of the name without an icon, accent without a color). Each field has a ✕ to go
  back to the default. Renaming the main screen moves `app.home` with it; deleting it clears `app.home`. The pure logic is in `src/lib/app.ts`,
  the form in `src/editor/AppSection.tsx`; the contract is in [`docs/api.md`](../../docs/api.md).
- **Web API data.** See the section below.
- **Modals for "new things".** *Add data source*, *Add screen* (name + starter: Blank or List detail, whose title and text are bound to
  `params`), *Add size* (the three sizes as cards with their point dimensions; existing ones are disabled) and *New widget* (templates with
  web API sources are "Starter apps", the others "Business") all use `ui/Modal.tsx`. Destructive actions (delete widget, unpair, roll back,
  delete screen, remove size, delete data source) use its in-app `ConfirmDialog` instead of `window.confirm`.
- **JSON.** Monaco (bundled locally, lazy-loaded, works offline) validating against `widget-definition.schema.json`. Valid JSON
  round-trips into the tree; invalid JSON shows an error and never overwrites the tree.

## Built-in lists and Check today

**Add data source** has a third kind, **Built-in list** (a habit list): a name, **Days shown** (7–371, default 168) and a table of items
(name, note, icon, color; add, remove, move up/down; at most 50). Item ids are made from the names when an item is created and stay the
same when it is renamed (`src/lib/sourceDraft.ts`, `src/editor/TrackerEditor.tsx`). Contract: [`docs/api.md`](../../docs/api.md#built-in-lists-tracker-sources).

In **On tap**, *When tapped* offers *Nothing*, *Open a screen* and *Check today*. Choosing one removes the other action. *Check today* picks the
list and the item: inside a repeat over `<list>.items` the item is `{{ <as>.id }}` ("The item of this row"), otherwise one item by name
(`src/lib/check.ts`).

## Built-in values and Change a value

**Add data source** also offers **Built-in values**: things the user logs with a tap, stored per user by the API. It has **Days shown**
(7–371, default 35) and up to 50 items, each with a name, note, icon, color and a **kind**:

- **Count** (glasses, reps): an optional **goal** and **Highest value** (default 9999). Starts again at 0 every day.
- **Choice** (mood): 2–10 options, each with a name, icon and color. One choice per day.
- **Date** (days since, countdowns): an optional date. A tap can set it to today.

The editor is `src/editor/StoreEditor.tsx` and the drafts are in `src/lib/sourceDraft.ts`. Item and option ids are made from the names and
stay the same when they are renamed. Contract: [`docs/api.md`](../../docs/api.md#built-in-values-store-sources).

In **On tap**, *When tapped* also offers **Change a value** (`src/lib/change.ts`). You pick the values, the item ("The item of this row"
inside a repeat), and **What to do**: add or take away an amount for a count, log an option or clear for a choice, reset to today or clear
for a date. A layer has one tap action, so picking one removes the others. In the preview a tap on a *Change a value* layer does nothing.
The layer tree marks it "changes a value".

The **Water**, **Days since** and **Mood** starter templates use them.

## Web API data

In **Data & settings → Data**, **Add data source** opens a modal. Step 1 asks *What kind of data?*: **Web API** (any web address that
returns JSON) first, then each ready-made source. Step 2 configures it (**Back** returns to step 1). The API server makes web requests,
never the phone (contract: [`docs/api.md`](../../docs/api.md#web-api-sources-builder-defined)).

- **Local draft.** The modal edits a copy. The definition (and so autosave) only changes when you press **Add data source** /
  **Save changes**, which stays disabled, with the reason beside it, while the draft is invalid (schema check with `schemas.DataSourceRef`,
  duplicate names, reserved `user`/`now`). Closing with unsaved changes asks to discard. Editing a row opens the same modal prefilled,
  with **Delete** (confirmed) in the footer; every opening is a fresh modal, so test results never move between sources.
- **Left column.** Name used in bindings (suggested from the URL's host: `api.open-meteo.com` → `openMeteo`, until you type one), URL
  (checked as you type: `https://` and a host), collapsible **Headers & secrets** (rows have stable ids, so typing a name keeps focus) and
  **Reshape the response (optional)** (JSONata). A new source starts with an empty URL.
- **Secrets.** Keys live on the server (`WIDGFRED_SECRET_<NAME>` + `WIDGFRED_SECRET_<NAME>_HOSTS`). The modal lists names from `GET /v1/builder/secrets`
  with the hosts they may be sent to; **Add as Authorization header** inserts `Bearer {{ secrets.NAME }}`. Values never reach the builder.
- **Response column.** **Test request** (`POST /v1/builder/sources/test`) shows status, time, size and issues, then **Result** (after the
  reshape, the data bindings see) and **Raw response** tabs (WAI-ARIA tabs, arrow keys). Both are collapsible trees (`editor/JsonTree.tsx`,
  lists show their first 20 items). Each row is one tab stop: click or Enter/Space copies its binding, e.g.
  `{{ weather.current.temperature_2m }}`; →/← open and close groups. If the browser refuses clipboard access, the tree says so. Names that
  are not identifiers get JSONata backticks (``{{ weather.`temperature_2m max` }}``) and list items use `[0]`. Copy a list's name to use
  it in a layer's **Repeat**. A list of objects also has **Show as list** (a pointer-only button, out of the tab order; keyboard and
  screen-reader users press **L** on the row, which announces it). It closes the source window and opens *Add a list* for that list,
  inserting into the selected container, else the root. Only offered for a saved, unchanged source and a result that isn't stale. The raw tab only copies when there is no reshape, since its names would not exist in bindings.
- **Stale results.** Changing the URL, a header or the reshape after a test dims the result with *Inputs changed — test again* and disables
  **Use as sample data** until you test again (`requestSignature` / `isStale`).
- **Sample data.** **Use as sample data** puts the raw response in the draft as `sample` when its JSON is at most 64 KB (otherwise
  the button is disabled with the reason); **Remove sample** clears it. Previews in *sample* mode use it (passing through the reshape).
- **Ready-made sources.** Name, parameters (key/value rows) and an example of the fields the source returns.
- **Refresh.** Web APIs send no change signals. With refresh mode *push* the Refresh section warns and offers **Switch to interval**.
- Pure logic (drafts, validation, name suggestion, stale results, rows) is in `src/lib/sourceDraft.ts`; path and sample helpers in
  `src/lib/httpSource.ts`.

## Code map

```
src/api.ts            typed fetch client; errors surface the API's { error, message, issues }
src/lib/              pure, tested logic: tree ops, scope flattening + repeat scope, screens/open helpers, date styles, event/latency pairing, definition helpers
src/preview/          the SwiftUI-like renderer (Renderer.tsx), widget container (WidgetPreview.tsx), screen frame (ScreenPreview.tsx), CSS helpers (style.ts)
src/ui/               Modal (focus trap, Esc, scroll lock, sticky footer, discard guard), ConfirmDialog + useConfirm, Tabs, Toast, clipboard helper
src/editor/           layer tree, property panel + controls, settings (data list), SourceModal + WebApiEditor/RegisteredEditor, JSON tree, JSON view, preview pane
src/pages/            Widgets, Editor, Devices, Activity
test/                 vitest (node): lib modules, golden fixtures through the renderer, UI render smoke tests
```

## How the preview approximates SwiftUI

The preview renders a resolved `Snapshot` at the family's exact point size (`familySize(family, device)`, 1 pt = 1 CSS px), inside
the widget container (16 pt content margin unless `fullBleed`, 22 pt corner radius, container background).

| SwiftUI | Web |
|---|---|
| `VStack` / `HStack` | flexbox column / row; `align` → `align-items`, `spacing` → `gap` (default 8, like SwiftUI's adaptive spacing) |
| `ZStack` | CSS grid with every child in one cell; `align` → `justify-items` + `align-items` |
| `Spacer` | `flex: 1 1 0` along the parent's axis, `minLength` as minimum |
| `.frame(maxWidth: .infinity)` | stretches on the parent's axis (`flex-grow` or `align-self: stretch`); `alignment` positions the content inside the frame box |
| `.padding().frame().background().cornerRadius().opacity()` | applied in that order: padding is inside the frame, background/clip/opacity wrap it |
| `Text` | text styles from `TEXT_STYLE_SIZES`, weight, design (`system-ui`, `ui-rounded`, `ui-monospace`, `ui-serif`), `lineLimit` → `line-clamp`, `minScale` → the font is shrunk until it fits (measured after layout) |
| live date styles | `timer` counts down/up each second, `relative` ("5 min"), `offset` ("+5 min"), `time`, `date`; ticks from one shared 1 s timer |
| `Icon` | lucide icons through the mapping in `icons.json` (`src/preview/icons.ts`; a test keeps it in sync) |
| `Gauge` / `Progress` | circular gauge as a 270° SVG arc, linear gauge and progress as a bar |
| `Chart` | bar / line / area as stretched SVG; optional x labels |
| `Heatmap` | one SVG (`viewBox` = cols×(cell+gap)−gap by rows×(cell+gap)−gap, `meet`) with a cell per value, filled column by column, oldest first; `role="img"`, label "41 of 168 days done" |
| shapes | filled `div`s (`Circle` 50%, `Capsule` pill, `RoundedRectangle` with `radius`) |
| `ScrollView` (screens only) | flex column that scrolls vertically inside the screen body; `align` and `spacing` like `VStack` |
| `check` | the node carries `data-check` and `data-check-done` (today's state from the data); preview taps do nothing |
| `open` | the node carries `data-open`; in Interact mode a click calls the editor, which resolves the screen with those params |
| `repeat` | never rendered: the API expands it, so resolved trees have no `repeat` (the editor only uses it for bind suggestions) |
| `hidden` | the node is not rendered (the templates use it for "show only when…") |
| `privacy` | renders normally; "Show privacy" outlines those nodes |

### Known gaps

- It is an approximation: SF Pro metrics, text wrapping and rounding differ from the device. The device is the source of truth.
- **Modifier order** (padding → frame → background → corner radius → opacity) and **`hidden` removing the node** are assumptions the
  iOS renderer has to match.
- Date styles are imitations: the sign convention of `offset` (+ for the future) and the compact `relative` text ("1 hr 5 min") are guesses to verify against the device.
- Gradients apply to backgrounds and fills; text, icons, gauges and charts use the first stop of a gradient color.
- No tinted/accented/vibrant rendering modes yet (`accentable` is stored, not previewed), no `Image`, `Button`, `Toggle`, `Link`,
  `Grid`, Lock Screen families, or `contentTransition` animation.
- `minScale` runs in the browser after layout; it does not run in server rendering.
- Charts stretch with the available box, so very thin boxes distort bars; axis labels are x only.
- The preview shows what the API resolved. Contrast and budget checks come from the API (`issues`), not from the browser.
