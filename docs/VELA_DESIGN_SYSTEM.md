# Vela's design system

One system for everything the browser draws: the window, what opens from its toolbar, menus, prompts, dialogs, Browser
settings, Vela's own settings and the new tab page. It follows Lamplight (the ProairetOS desktop framework) and Fluent's
structure: flat surfaces one step apart, a hairline instead of a shadow, a quiet ground for what is selected, and the
accent only for what is switched on, suggested or being typed in.

`node scripts/check-vela-port.mjs` fails when a sheet sets a size, corner, time or color of its own, or names a token that
does not exist.

## Where each part lives

| File | What it holds |
| --- | --- |
| `scripts/vela/tokens.css` | Every value. The only file that sets one |
| `scripts/vela-roles.css` | Firefox's own design tokens, given Vela's values. Prompts, panels and Firefox's pages follow through these |
| `scripts/vela-chrome.css` | The window: tab row, toolbar, address bar, small windows |
| `scripts/vela-surfaces.css` | What opens over the window: menus, panels, address results, find bar, the list of tabs, dialogs, prompts |
| `scripts/vela-places.css` | Firefox's Bookmarks and History panels |
| `scripts/vela-pages.css` | Browser settings, Extensions, `about:config` and dialogs; named in `DOCUMENTS` in `VelaPalette.sys.mjs`, never a website |
| `scripts/vela-dialogs.css` | The buttons of every dialog, added to Zen's `zen-theme.css` |
| `scripts/vela/vela-page.css` | Vela's settings (`about:vela`) and Vela's own panels |
| `scripts/vela-home.css` | The new tab page |

## The values

**Spacing** is in steps of 4 px: `--vela-space-1` (4) to `--vela-space-12` (48). `--vela-space-half` (2) is only for inside a
control. Between neighbors 8, inside a card 12 or 16, between sections 24 or 32.

**Type** has five sizes, each with its line: caption 12/16, label 13/18, body 14/20, subtitle 18/24, title 28/36. Weight is
regular, or `--vela-strong` for a heading and the place in view. The face is the system's; the serif belongs to the wordmark.

**Icons** are 20 px, or 16 px inside a control of 24 or 28. Every line is 1.5 px at any size (`vector-effect:
non-scaling-stroke`), round ends, `context-stroke` or `context-fill` for the color.

**Controls** are 24 px inside a tab or row, 32 px as a rule, 40 px where the control is a whole place (a list
row). **The window** has a 40 px tab row and a 44 px toolbar.

**Corners**: 4 px for something inside a control, 6 px for controls, 8 px for cards, panels, menus and dialogs. The two
fields at the top of a page (address, search) are pills.

**Surfaces**, from the back: `--vela-window` (tab row), `--vela-layer` (toolbar, panels, menus, the page's own
ground), `--vela-surface` (cards, fields, buttons), `--vela-raised`. A card is separated by `--vela-hairline`; a control by
`--vela-edge`. Only what floats has `--vela-float`.

**Colors** are roles, never values. System colors use the desktop's scheme and accent; in a ProairetOS session the palette
chosen there arrives as `--lamplight-*` and replaces them, given more depth in the same hues (a deeper ground, fuller
steps; a gray palette stays gray). `--vela-container` is the accent as a ground (what is on now), `--vela-beside` a tone next
to it, and `--vela-glow` the light the two cast on the new tab page. Vela's own palette is the fallback when that is chosen.

**States** are shares of the ink, so they look alike in every palette: pointed at 6%, pressed 4%, selected 9%, selected and
pointed at 12%, disabled ink 40%. Keyboard focus is `--vela-focus-ring`, 2 px in the ink, on every control.

**Motion**: 120 ms for a state, 200 ms for something that moves, 280 ms for a panel, on one curve in (`--vela-ease`) and one
out. With reduced motion all three are 0.

**More contrast** makes hairlines and edges strong and muted words full ink. **High contrast** (forced colors) uses the
system's colors for every role and `Highlight` for every state.

**Material**: in a ProairetOS session with transparency effects the compositor draws Mica behind the tab row and
toolbar, and Vela lets 34% of it through (`vela-material`). An unfocused window, More contrast, high contrast and every
other desktop get the same layout on solid ground.

## Windows

The tabs shrink from 220 px to 72 px before the row scrolls; the selected one keeps 112 px. Nothing Vela adds stands beside
the page: Spaces, the Hub, Capture and Downloads open in one flyout (`VelaFlyout.sys.mjs`, 360 px) that lies over it and
closes on Escape or a click elsewhere. Bookmarks and History are Firefox's sidebar, there only while open, at most 42% wide. The new tab page keeps
to a 712 px column and its shortcuts fill the rows that fit.

## Adding something

1. Take tokens; if a value is missing, add it to `tokens.css` with its reason, and here.
2. Draw it in the file for its kind, above. A rule for one screen that repeats another belongs with the other.
3. Give it hover, pressed, selected, disabled and keyboard focus from the states above, and check high contrast.
4. Run `node scripts/check-vela-port.mjs` and `scripts/test/run.sh <patched release>`.

## The logo

Vela's logo is the owner's picture (`scripts/vela-logo.png`, and `vela-logo-small.png` for 32 px and under, December 31, 2026), drawn by `scripts/draw-vela-logo.py` with soft light in the manner of Firefox and Edge (no streaks, bright edges or rim): never recolored or tinted, in any palette, and redrawn only at the owner's word.
`scripts/make-vela-logo.py` writes every size of it.

## Handing things over

Only on the person's press, never from a private window, and only what this ProairetOS says it takes (`can` in `app.json`):

| What | Where it goes | How |
| --- | --- | --- |
| A page, or the words selected on it | the form of the app that keeps its kind: a recipe in Soma, an expense or bill in Oikonomia, a booking in Poreia, a belonging in Ktema, a page's events in Calendar's import. Only apps added in ProairetOS (`send` in `app.json`); saved only there, by the person | `what: "send"` |
| A link to a recipe | Soma's import, which reads the address itself; only where ProairetOS says `send-link` | `what: "send"`, `link: true` |
| Selected text | Notepad, a new unsaved note | `ask-<token>.json`, `what: "note"` |
| A finished download | Files | `what: "file"` |
| An invitation (`.ics`) | Calendar's import, reviewed before anything is added | `what: "event"` |
| A website | the dock and App Center | `what: "website"` |
| A picture or PDF | the system's default app for it, whichever that is | `VelaHandoff.defaultApp` |
| A page | another device of the account | `VelaSync.send` |

An installed website opens in a window of its own (`scripts/vela/VelaSites.sys.mjs`): the page under the desktop's title bar, with no tabs,
toolbar or menus. ProairetOS starts it with `vela --vela-site <id> --vela-site-url <address> --vela-site-name <name>` where the package holds
`/opt/vela/site-windows`. The window is Firefox's own for one site (`:root[taskbartab]`), so session restore, new tabs and links leave it
alone, and its app id is `vela-site-<id>`. A page of another site shows whose it is, with Back to the app. Tests: `scripts/test/test_sites.py`.

Vela keeps its own saved passwords: ProairetOS has no Passwords app to hand them to.

## Browsing spaces

Tabs, tab groups, names and icons are Zen's and Firefox's own and come back with the session. `VelaSpaces.sys.mjs` keeps the
rest as references: a note, website addresses, capture ids and file paths. Files stay on the device; the others sync with the space.

## Reading list and notes

`VelaReading.sys.mjs`, profile file `vela-reading.json`; a saved article's words are plain text in `vela-reading/<id>.json` on this
device, never markup and never sent. Sync is off until turned on. Then `want-reading` stands in the shared folder, ProairetOS writes
`reading.json` (the notes made in Vela as Mneme has them, and no other), and each change here goes over as an ask
(`what: "reading"`, `put` or `remove`). The later change wins. Entries put in one account are neither shown nor given to another.
Mneme's records are sealed with the account's key before they leave a device. Nothing is kept from a private window.

A flyout's page ends with the flyout: what should still run after it closes is a function of the window, given to
`owner.setTimeout` as it is, never wrapped in one of the page's.

## Sync

History is a kind of its own, off until turned on: the last 30 days, at most once every five minutes. Status comes from what the account
last did (`synced`, `trouble` in `in.json`); waiting, backoff and rate limits are ProairetOS's own sync.
