# Vela, the ProairetOS browser

**Vela** is the web browser of **ProairetOS**. Its engine is derived from
[Zen Browser](https://github.com/zen-browser/desktop), which is built on
[Mozilla Firefox](https://www.mozilla.org/firefox/). People see Vela: its name, logo, window and new tab page.

![Vela, dark](docs/vela/vela-dark.png)

## The window

- **Tab row**: the selected tab joins the toolbar under it. Tabs drag to another place, close with the middle button and
  move with the arrow keys; a right-click opens Firefox's own tab menu. **All tabs** at the end finds open and recently
  closed tabs. These are Firefox's real tabs: session restore, shortcuts and extensions work as before.
- **Browsing spaces**, at the row's start: Zen's workspaces, each with its own tabs, name and icon.
- **Toolbar**: the address bar, split view, downloads while there are any, the ProairetOS Hub and the browser's own menu, which
  also holds Home, Tabs from other devices, Save page in this space, sending a page to a device, Install this website and
  Settings.
- **Split view**: two to four pages beside each other, from the toolbar button or by dragging a tab onto the page
  (`VelaSplit.sys.mjs`; the view is Zen's).
- **Sleeping tabs**: a tab not looked at for two hours (Settings → Tabs and browsing) is unloaded until opened. Pinned tabs,
  tabs playing sound or in a call, sites that may send notifications and pages with something typed stay loaded
  (`VelaSleep.sys.mjs`).
- **Address results** by kind: the best match, open tabs, bookmarks and history, search (`VelaResults.sys.mjs`).
- **ProairetOS in the address bar**, off until turned on (Settings → Search): records and files there that match, by title, asked on this device only and never from a private window (`VelaFound.sys.mjs`; ProairetOS answers from `velaSearch.ts`, ability `search`).
- **The new tab page's background**, chosen behind its pencil button: the palette's own color with the accent's light on it, ProairetOS's wallpaper, or a picture of the person's own kept in the profile.
- **New tab page**: the logo, a search field and shortcuts. **Continue browsing** (tabs closed lately), another
  device's tabs, what is coming up and the **ProairetOS wallpaper** are off until chosen. No news, ads or sponsored shortcuts.
- **Colors**: the system's light or dark scheme and accent; in a ProairetOS session the palette chosen there. Vela's own
  charcoal and gold is the other choice.
- **With ProairetOS**: its pages open in its own windows, and load in Vela when it does not answer. The **Hub** shows the
  account and sync, what is coming up, Quick Capture, recent downloads and another device's tabs. **Capture**, in the address
  bar and the page menu, saves a page or its selected words as Do, Remember, Make time or Thinking. The page menu also has
  Save to Mneme. Sync goes through the ProairetOS account, sealed, off until turned on, never from a private window.
- **This page**, first in the address bar: reader view, read aloud, read later, a note, screenshot, picture-in-picture,
  translate, find and print, then the site's own zoom, light or dark, sound, autoplay, tracking protection and permissions
  (`VelaSite.sys.mjs`). The button at the other end of the address bar holds the extensions.
- **Commands and tabs** (Ctrl+K): open tabs in every space, spaces, the reading list, settings and what the browser can do.
  Nothing typed there leaves the device.
- **Reading list and notes**: pages to read and notes, kept in the profile and usable without an account. The words of a saved
  article stay on this device for reading without a connection. With `vela.reading.sync` on they are also notes in Mneme.
- **Keyboard shortcuts** can be changed in Settings → Tabs and browsing. Firefox keeps them (`customKeys.json`).
- **A new profile** is shown one page once: import, colors, default browser, new tab page and ProairetOS (`about:vela#welcome`).
- **Settings** (`about:preferences`) includes Vela controls in the existing categories. ProairetOS integration and sync
  are under Account and sync. The browser manages privacy, site data and permissions directly.

Light: [docs/vela/vela-light.png](docs/vela/vela-light.png). Match system colors: [docs/vela/vela-system-colors.png](docs/vela/vela-system-colors.png).

The changes are browser-window code and stylesheets for the browser's own pages, never anything put into websites.
Every measure, color and motion comes from one system: [docs/VELA_DESIGN_SYSTEM.md](docs/VELA_DESIGN_SYSTEM.md).

## Where it lives

| File | What it is |
| --- | --- |
| `scripts/vela-native.js` | The tab row, the toolbar's own buttons and the page menu |
| `scripts/vela/` | Vela's modules (flyout, Hub, Capture, colors, sync, hand-off, security, new tab page) and `about:vela` |
| `scripts/vela/tokens.css` | The design system's values; the other `scripts/vela-*.css` sheets read them |
| `scripts/test/` | Tests in the real browser: `scripts/test/run.sh <patched release>` |
| `scripts/vela-home.css` | The new tab page; `build-vela-home.py` puts the logo and wordmark inside it |
| `scripts/vela-logo.png`, `vela*.svg`, `vela-wordmark.svg`, `vela-icons/` | Logo (the owner's V ribbon in ProairetOS's gold, brown and cream; `make-vela-logo.py` writes every size of it), wordmark (drawn by `make-vela-wordmark.py`), line icons |
| `scripts/fonts/` | EB Garamond for the wordmark (SIL Open Font License, `OFL-EB-Garamond.txt`) |
| `prefs/zen/vela.yaml` | Vela's settings and the new tab shortcuts |
| `configs/branding/` | App icons and About-window art |

Vela's layout depends on these Zen settings, which are set in place in `prefs/`, kept by `vela-native.js` and left out of the settings page (`settings_that_work` in `vela-overlay.py`): `zen.view.use-single-toolbar` and
`zen.view.sidebar-expanded` off (the two-row window; Zen's own sidebar stays out of sight), `zen.view.show-newtab-button-top` off
(new tabs open at the end of the row), `zen.urlbar.replace-newtab` off (the new tab page, not a floating address
bar), `zen.urlbar.behavior` normal, and `zen.welcome-screen.seen` on (Zen's own first-run welcome is skipped).

## See it without building

```bash
scripts/vela-preview.sh                  # on this screen
scripts/vela-preview.sh --shot out.png   # on a virtual screen, saving a picture
```

The preview downloads the official Zen release Vela is based on (1.28b; `ZEN_VERSION` picks another) into
`.vela-preview/`. It puts Vela into a copy of that release's app archive the way the build does, and starts it with
Vela's settings in its own profile. Use it to check a change to the look in seconds; the full build is still the
real thing.

## Install on ProairetOS or Ubuntu

```bash
scripts/package-vela-deb.sh              # makes dist/vela_<version>_amd64.deb in about two minutes
sudo apt install ./dist/vela_*_amd64.deb
```

The package is the official Zen release Vela is based on (`scripts/vela-release.json` pins its version and SHA-256),
with Vela put in by `scripts/vela-overlay.py` the same way the preview does: the window and new tab page, Vela's
settings, the Vela name in English and Vela's icons. It installs to `/opt/vela` with `vela` on the path, a launcher
in the application menu and the system's browser choices, and has no updater of its own: a newer package brings the
update. The code changes that only a source build carries (Settings without the mods store link, Share entries
hidden) are covered by settings that point those services at addresses that never resolve. The **Vela package**
workflow builds it from the Actions tab; a `vela-<version>` tag attaches it to a release. Vela's own version is in
`scripts/vela-version` (`1.0-beta1`, then `1.0`); give each release a new one.

## Build on Ubuntu

This repository expects the Zen/Firefox engine checkout in `engine/` and its build dependencies (and
`librsvg2-bin` for the icons). On the `proairetos` branch:

```bash
npm run init                     # first time: download and import the engine
node scripts/check-vela-port.mjs
bash scripts/apply-vela-native.sh
bash scripts/install-vela-launcher.sh   # optional: Vela in the application menu
```

`apply-vela-native.sh` links Vela's stylesheet and script into `browser.xhtml`, packages them with the logo, icons
and font, and adds the new tab stylesheet. It then brands the build (`apply-vela-branding.sh`) and runs
`mach build faster`. It is safe to run again. `package-proairetos-dev.sh` makes a development `.deb`.

## Settings

Old `about:vela` settings links open the matching category in Settings. Welcome and saved articles still use `about:vela`.

The underlying preferences are also available in `about:config`:

| Preference | What it controls | Default |
| --- | --- | --- |
| `vela.theme.colors` | `system` or `vela` | `system` |
| `vela.hub.show`, `vela.hub.upcoming` | The ProairetOS Hub in the toolbar, and what is coming up in it | `true` |
| `vela.capture.button` | Capture in the address bar | `true` |
| `vela.home.continue`, `vela.home.devices`, `vela.home.wallpaper` | Continue browsing, another device's tabs, and the ProairetOS wallpaper, on the new tab page | `false` |
| `vela.home.picture` | The person's own picture on the new tab page (`vela-background.jpg` in the profile), never synced | `false` |
| `vela.search.proairetos` | ProairetOS's records and files among the address bar's results | `false` |
| `vela.reading.sync`, `vela.reading.button` | Reading list and notes kept in Mneme too; their button in the toolbar | `false` |
| `vela.first.done` | Set once the first page has been offered | `false` |
| `vela.home.layout` | Where those widgets stand, their heights and the columns' widths, as arranged on the page | empty |
| `vela.home.weather`, `.upcoming`, `.todo`, `.capture`, `.practices`, `.attention` | The widgets from ProairetOS on the new tab page: Weather, Your day, Today's to-do, Quick capture, Daily practices, Worth your attention (`scripts/vela/VelaWidgets.sys.mjs`) | `false` |
| `vela.mods.findbar` | Find-in-page refinement | `true` |
| `vela.mods.urlbar` | Address bar results refinement | `true` |
| `vela.mods.menus` | Menu refinement | `true` |

Source inspiration and MIT attributions for the refinements: [VELA_MODS_NOTICES.md](scripts/VELA_MODS_NOTICES.md).

## Updates

On Linux, Vela is updated by its package, the way Ubuntu's and Debian's own Firefox builds are. Its `.deb` updates
through the ProairetOS update or apt, so Linux builds have no updater of their own (`configs/linux/mozconfig`;
`VELA_UPDATER=1` keeps it). Every build's update address is a reserved name that never resolves
(`updateHostname` in `surfer.json`), so no Vela build can fetch Zen's updates. About Vela's update links lead to
this repository's releases. A Windows or macOS build would need Vela's own signed update files and an update feed
before it updates itself.

## Zen's online services

Vela talks to no Zen server unless you choose to. **Sharing** spaces, folders, split views and boosts would upload them
to Zen's share server, so it is off (`zen.share.enabled`), and its address never resolves. **Zen's mods store** may not
install mods into Vela, because they are made for Zen's layout; Vela's own refinements are built in. A mod file can
still be imported in Settings.

## Branding: Vela and Zen

The product name, logo, icons and English user-visible strings are **Vela**: `surfer.json` (all build kinds),
`configs/branding/`, and `scripts/brand-vela-ui.py`. That script rewrites Firefox and Zen's English strings while
keeping keys, placeholders, line endings and URLs, and repairs translation files an older version of it damaged.

Names people don't see keep their upstream spelling, so profiles, updates from upstream and extensions keep
working. These include preference names such as `zen.view.*`, code identifiers, file paths, the `zen` executable
name and window class. Languages other than English may still show upstream labels.

## Licenses and upstream attribution

Vela is a fork of **Zen Browser**; Zen Browser is based on **Mozilla Firefox**. All upstream authors keep credit
for their work, and their licenses, including the Mozilla Public License 2.0, remain in effect. Rebranding the
browser does not change those licenses or make the engine original to Vela. EB Garamond is under the SIL Open Font
License 1.1. See the bundled license files and the [mod notices](scripts/VELA_MODS_NOTICES.md).

Changes are developed on the `proairetos` branch. The upstream names in this README are attribution, not product
branding.
