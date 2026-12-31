/* about:vela. Each section reads what it shows when it opens and again on the actions in it; nothing is kept here. */
import { el, icon, button, iconButton, browserWindow, say, ask, followColors, watchPref, size, number } from "chrome://browser/content/vela/dom.js";

const { WIDGETS } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaWidgets.sys.mjs");
const { VelaBridge } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaBridge.sys.mjs");
const { VelaSecurity } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaSecurity.sys.mjs");
const { VelaHome } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaHome.sys.mjs");
const { VelaSync } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaSync.sys.mjs");

const { VelaHandoff } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaHandoff.sys.mjs");
const { VelaReading } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaReading.sys.mjs");
const { VelaKeys } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaKeys.sys.mjs");
const { VelaFirst } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaFirst.sys.mjs");
const page = document.getElementById("page");
const day = time => new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(time);
const moment = time => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(time);

// ---------- Parts ----------
const group = (title, ...rows) => el("section", { class: "v-group" }, title && el("h2", {}, title), el("div", { class: "v-card" }, ...rows));
const row = (title, detail, ...end) => el("div", { class: "v-row" }, el("div", { class: "v-row__text" }, el("span", {}, title), detail && el("small", {}, detail)), ...end);
const fact = (title, value) => row(title, null, el("span", { class: "v-value" }, value));
/** Vela's package version as a person reads it: `1:1.0~beta1` is 1.0 beta, `1:1.0~beta2` 1.0 beta 2, `1:1.0` 1.0. */
const versionWords = version => (version ?? "").replace(/^\d+:/, "").replace(/~beta1$/, " beta").replace(/~beta(\d+)$/, " beta $1");
const NOT_READ = "Couldn’t read this.";

function toggle(title, { detail, on, set, disabled }) {
  const input = el("input", { type: "checkbox", role: "switch", checked: on, disabled, onchange: () => set(input.checked) });
  return el("label", { class: "v-row" }, el("span", { class: "v-row__text" }, el("span", {}, title), detail && el("small", {}, detail)), input);
}
const prefToggle = (title, name, fallback, extra = {}) => toggle(title, {
  ...extra, on: Services.prefs.getBoolPref(name, fallback), set: value => Services.prefs.setBoolPref(name, value),
});

// ---------- Appearance ----------
/** One choice of a few, stored in a text setting. */
function choice(title, name, fallback, options) {
  const now = Services.prefs.getStringPref(name, fallback);
  return el("div", { class: "v-row", role: "radiogroup", "aria-label": title }, el("span", { class: "v-row__text" }, title),
    el("div", { class: "v-segments" }, ...options.map(([value, label]) => el("label", {},
      el("input", { type: "radio", name, checked: value === now, onchange: () => Services.prefs.setStringPref(name, value) }), el("span", {}, label)))));
}
async function appearance() {
  const { can } = await VelaBridge.about();
  return [
    group("Colors",
      choice("Colors", "vela.theme.colors", "system", [["system", VelaBridge.app ? "ProairetOS" : "System"], ["vela", "Vela"]]),
      VelaBridge.app && fact("Transparency", can.includes("material") ? "On, from ProairetOS" : "Off"),
      row("Light or dark for websites", null, button("Change", () => openPreferences("general")))),
    group("Window",
      prefToggle("Floating find bar", "vela.mods.findbar", true),
      prefToggle("Vela address bar results", "vela.mods.urlbar", true),
      prefToggle("Vela menus", "vela.mods.menus", true)),
  ];
}

// ---------- Tabs ----------
async function tabs() {
  return [
    group("Sleeping tabs",
      prefToggle("Unload tabs not in use", "vela.tabs.sleep", true, { detail: "Pinned tabs, tabs playing sound, sites that send notifications and pages with a form filled in stay loaded." }),
      el("label", { class: "v-row" }, el("span", { class: "v-row__text" }, "After"),
        el("select", { class: "v-select", onchange: event => Services.prefs.setIntPref("vela.tabs.sleep.minutes", Number(event.target.value)) },
          ...[[30, "30 minutes"], [60, "1 hour"], [120, "2 hours"], [240, "4 hours"], [480, "8 hours"]].map(([minutes, label]) => el("option", { value: String(minutes), selected: minutes === Services.prefs.getIntPref("vela.tabs.sleep.minutes", 120) }, label))))),
    group("Pointing at a tab",
      prefToggle("Tab details", "vela.tabs.hoverPreview", true),
      prefToggle("Picture of the page", "vela.tabs.hoverPicture", true, { detail: "Kept in memory only, and never made in a private window." })),
    group("Toolbar", prefToggle("Split view button", "vela.tabs.splitButton", true)),
    group("Translation",
      prefToggle("Translate pages", "browser.translations.enable", true, { detail: "Pages are translated on this device. A language is downloaded from Mozilla the first time it is used." }),
      prefToggle("Offer to translate", "browser.translations.automaticallyPopup", false)),
  ];
}

// ---------- New tab page ----------
const NEW_TAB = "browser.newtabpage.activity-stream.";
async function newTab() {
  const { can } = await VelaBridge.about();
  const picture = can.includes("wallpaper");
  // A picture is chosen on the page itself, behind its pencil button.
  const own = await IOUtils.exists(PathUtils.join(PathUtils.profileDir, "vela-background.jpg"));
  const background = Services.prefs.getBoolPref("vela.home.picture", false) ? "picture" : Services.prefs.getBoolPref("vela.home.wallpaper", false) ? "proairetos" : "color";
  return [
    group("Sections",
      prefToggle("Search", NEW_TAB + "showSearch", true),
      prefToggle("Shortcuts", NEW_TAB + "feeds.topsites", true),
      prefToggle("Continue browsing", "vela.home.continue", false, { detail: "Tabs you closed lately and your last session, on this device." }),
      VelaBridge.app && prefToggle("Tabs from another device", "vela.home.devices", false, { detail: "From browser sync." })),
    WIDGETS.some(each => can.includes(each.needs)) && group("Widgets from ProairetOS", ...WIDGETS.filter(each => can.includes(each.needs)).map(each => prefToggle(each.title, each.pref, false))),
    group("Shortcuts", el("label", { class: "v-row" }, el("span", { class: "v-row__text" }, "Rows"),
      el("select", { class: "v-select", onchange: event => Services.prefs.setIntPref(NEW_TAB + "topSitesRows", Number(event.target.value)) },
        ...[1, 2, 3, 4].map(rows => el("option", { value: String(rows), selected: rows === Services.prefs.getIntPref(NEW_TAB + "topSitesRows", 1) }, String(rows)))))),
    group("Background", el("label", { class: "v-row" }, el("span", { class: "v-row__text" }, "Background"),
      el("select", { class: "v-select", onchange: event => {
        Services.prefs.setBoolPref("vela.home.wallpaper", event.target.value === "proairetos");
        Services.prefs.setBoolPref("vela.home.picture", event.target.value === "picture");
      } }, ...[["color", "Color"], picture && ["proairetos", "ProairetOS wallpaper"], own && ["picture", "Your picture"]].filter(Boolean)
        .map(([value, label]) => el("option", { value, selected: value === background }, label))))),
  ];
}

// ---------- ProairetOS ----------
async function proairetos() {
  const here = Boolean(VelaBridge.app);
  const { can } = await VelaBridge.about();
  return [
    ...appsGroups(here),
    here ? null : el("p", { class: "v-note" }, "Vela isn’t running in a ProairetOS session on this device, so its pages open in Vela."),
    group("Proairetos pages",
      prefToggle("Open in ProairetOS", "vela.proairetos.openInApp", true, { disabled: !here, detail: "Pages in private windows always open in Vela." }),
      here && fact("If ProairetOS doesn’t open a page", "Vela says so and offers it here")),
    here && group("Toolbar",
      prefToggle("ProairetOS Hub", "vela.hub.show", true),
      can.includes("today") && prefToggle("Coming up in the Hub", "vela.hub.upcoming", true),
      prefToggle("Capture in the address bar", "vela.capture.button", true)),
    can.includes("search") && group("Address bar", prefToggle("Search ProairetOS", "vela.search.proairetos", false, { detail: "Your records and files, by title. What you type stays on this device, and private windows never ask." })),
    group("Page menu and downloads",
      prefToggle("Capture", "vela.proairetos.capture", true),
      prefToggle("Save to Mneme", "vela.proairetos.mneme", true),
      can.includes("notepad") && prefToggle("Open selected text in Notepad", "vela.proairetos.notepad", true),
      can.includes("files") && prefToggle("Save downloads to Files", "vela.proairetos.files", true),
      can.includes("calendar") && prefToggle("Add invitations to Calendar", "vela.proairetos.calendar", true),
      can.includes("websites") && prefToggle("Install websites in the dock", "vela.proairetos.websites", true)),
    here && group("ProairetOS on this device",
      fact("Confirms that a page opened", can.includes("answer") ? "Yes" : "Not in this version"),
      row("Settings and Updates", null, button("Open settings", () => openPlace("/settings")))),
  ];
}
/** Whether the system opens links in Vela, or null where it is not installed as one of its programs. */
function defaultRow() {
  const gio = Cc["@mozilla.org/gio-service;1"]?.getService(Ci.nsIGIOService);
  let vela = null, now = null;
  try { vela = gio.createHandlerAppFromAppId("vela.desktop"); } catch { /* Not installed as a program of this device. */ }
  try { now = gio.getAppForURIScheme("https"); } catch { /* None chosen. */ }
  if (!vela) return null;
  const mine = Boolean(now && (now.id ?? now.name) === (vela.id ?? vela.name));
  return row("Default browser", null, el("span", { class: "v-value" }, mine ? "Vela" : now?.name || "None"), !mine && button("Use Vela", () => {
    try {
      for (const scheme of ["http", "https"]) vela.setAsDefaultForURIScheme(scheme);
      vela.setAsDefaultForMimeType("text/html");
    } catch { say("Couldn’t change the default browser."); }
    void draw();
  }));
}
/** The system's default apps, which decide what opens a file or a link; Vela only asks for them. */
function appsGroups(here) {
  const reader = VelaHandoff.defaultApp({ type: "application/pdf", name: "a.pdf" }), photos = VelaHandoff.defaultApp({ type: "image/png", name: "a.png" });
  return [group("Default apps",
    defaultRow(),
    prefToggle("Open pictures and PDFs in the default app", "vela.open.defaultApps", true, { detail: [reader && `PDFs in ${reader.name}`, photos && `pictures in ${photos.name}`].filter(Boolean).join(", ") || "No other app is set for them.", disabled: !reader && !photos }),
    here && row("All default apps", null, button("Open settings", () => openPlace("/settings?system-settings=view:file-associations"))))];
}
async function openPlace(path) {
  if (!(await VelaBridge.open("https://proairetos.com" + path))) say("Couldn’t open ProairetOS.");
}

// ---------- Sync ----------
const SYNC_NAMES = {
  bookmarks: ["Bookmarks"], shortcuts: ["Shortcuts", "On the new tab page"], preferences: ["Preferences", "Appearance, toolbar and new tab page"],
  workspaces: ["Browsing spaces", "Names, icons, notes, saved websites and links to captures"], tabs: ["Open tabs", "Shown on your other devices"],
  history: ["History", "Pages visited in the last 30 days. Clearing all history here leaves it on your other devices."],
};
const SYNC_STATE = {
  waiting: "Waiting for ProairetOS", "signed-out": "Sign in to ProairetOS to sync", locked: "Unlock your account in ProairetOS to sync",
  local: "Your account keeps its data on this device only", paused: "Browser sync is off in ProairetOS",
  "other-account": "A different account is signed in to ProairetOS. Turn sync off and on to use it here.", "too-large": "There is too much to sync",
};
const SYNC_TROUBLE = {
  offline: "Offline. It will sync once this device is connected.", limited: "Your storage asked ProairetOS to wait. It will be tried again.", failed: "ProairetOS couldn’t sync. It will be tried again.",
};
function sync() {
  const status = VelaSync.status;
  if (status.unavailable) {
    return [el("p", { class: "v-note" }, status.unavailable === "private" ? "Sync is off while Vela always uses private browsing."
      : "Sync uses the account that is signed in to ProairetOS on this device. Vela isn’t running in a ProairetOS session.")];
  }
  const state = !status.on ? null : status.error ?? SYNC_STATE[status.state] ?? SYNC_TROUBLE[status.trouble] ?? (status.lastRun ? `Last synced ${moment(status.lastRun)}` : "Syncing");
  return [
    group(null,
      toggle("Sync this browser", { on: status.on, detail: "Uses your ProairetOS account. Encrypted on this device before it is stored. Private windows are never included.",
        set: on => Services.prefs.setBoolPref("vela.sync.enabled", on) }),
      state && row(state, status.held.length ? `Much of what was here is missing (${status.held.map(kind => SYNC_NAMES[kind][0].toLowerCase()).join(", ")}), so nothing was removed from your account.` : null,
        button("Sync now", async event => { event.target.disabled = true; await VelaSync.now(); void draw(); }))),
    status.on && group("What to sync", ...Object.entries(SYNC_NAMES).map(([kind, [name, detail]]) =>
      prefToggle(name, "vela.sync." + kind, kind !== "history", { detail }))),
    status.on && group("Pages sent to this device", prefToggle("Notify when one arrives", "vela.sync.notify", true)),
    status.on && status.devices.length > 0 && group("Other devices", ...status.devices.map(device => {
      const count = device.windows.reduce((sum, each) => sum + each.tabs.length, 0);
      return row(device.name, `${count === 1 ? "1 open tab" : `${number(count)} open tabs`}${device.at ? `, ${moment(device.at)}` : ""}`,
        count > 0 && button("Open its tabs here", () => {
          const opened = VelaSync.openTabs(browserWindow(), device.windows.flatMap(each => each.tabs));
          say(opened === 1 ? "1 tab opened." : `${number(opened)} tabs opened.`);
        }));
    })),
  ];
}

// ---------- Security and privacy ----------
const CONNECTION = {
  secure: ["Secure connection", "good"], "not-secure": ["Not secure", "bad"], partly: ["Parts of this page aren’t secure", "warn"],
  exception: ["You accepted this site’s certificate", "warn"], "not-verified": ["Not verified", "plain"],
};
const LEVELS = { standard: "Standard", strict: "Strict", custom: "Custom" };
const KINDS = { trackers: "Tracking content", cookies: "Cross-site tracking cookies", social: "Social media trackers", fingerprinters: "Fingerprinters", cryptominers: "Cryptominers" };

const LISTED = { on: "Blocked", off: "Not blocked", none: "Not checked in this version" };
const mark = (text, tone) => el("span", { class: `v-mark v-mark--${tone}` }, text);

function openPreferences(pane) { browserWindow().openPreferences(pane); }

async function security() {
  const [protection, settings, permissions, version, extensions, about] = await Promise.all([
    VelaSecurity.protection(), VelaSecurity.settings(), VelaSecurity.permissions(), VelaSecurity.version(), VelaSecurity.extensions(), VelaBridge.about(),
  ]);
  const sites = VelaSecurity.openSites(browserWindow());
  return [
    updateGroup(version, about),
    protectionGroup(protection),
    group("Open sites", ...(sites.length ? sites.map(siteRow) : [el("p", { class: "v-empty" }, "No sites open in this window.")])),
    group("Protection", ...(settings ? settingRows(settings, extensions) : [el("p", { class: "v-empty" }, NOT_READ)])),
    permissionGroup(permissions),
    siteDataGroup(),
  ];
}

function updateGroup(version, about) {
  // Only what ProairetOS checked itself: it reads the release and verifies its signature (computer.cjs, checkVelaUpdate).
  const checked = about.vela;
  const words = !checked || typeof checked.at !== "number" ? "Not checked"
    : checked.state === "current" ? `Up to date, checked ${moment(checked.at)}`
      : checked.state === "available" && typeof checked.version === "string" ? `${versionWords(checked.version.slice(0, 60))} is available`
        : `Couldn’t be checked, ${moment(checked.at)}`;
  return group("Vela",
    ...(version ? [fact("Version", versionWords(version.package) || `Preview of ${version.engine}`), fact("Browser engine", `Firefox ${version.firefox}`)] : [fact("Version", NOT_READ)]),
    row("Updates", words, VelaBridge.app && button("Open Updates", () => openPlace("/settings?system-settings=system-updates"))));
}

function protectionGroup(data) {
  if (!data) return group("Tracking protection", el("p", { class: "v-empty" }, NOT_READ));
  const week = data.days.reduce((sum, each) => sum + each.count, 0);
  const most = Math.max(1, ...data.days.map(each => each.count));
  const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });
  return group("Tracking protection",
    row("Level", null, el("span", { class: "v-value" }, LEVELS[data.level] ?? "Custom"), button("Change", () => openPreferences("privacy-trackingprotection"))),
    el("div", { class: "v-block" },
      el("p", { class: "v-figure" }, el("strong", {}, number(week)), week === 1 ? " tracker blocked in the last 7 days" : " trackers blocked in the last 7 days"),
      week > 0 && el("ol", { class: "v-bars", "aria-label": "Trackers blocked by day" }, ...data.days.map(each =>
        el("li", { style: `--part: ${each.count / most}`, "aria-label": `${weekday.format(new Date(each.day))}: ${number(each.count)}`, title: number(each.count) },
          el("i"), el("span", { "aria-hidden": "true" }, weekday.format(new Date(each.day)))))),
      week > 0 && el("dl", { class: "v-facts" }, ...Object.entries(KINDS).filter(([kind]) => data.kinds[kind] > 0)
        .flatMap(([kind, name]) => [el("dt", {}, name), el("dd", {}, number(data.kinds[kind]))])),
      data.since && el("p", { class: "v-quiet" }, `${number(data.total)} since ${day(data.since)}`)));
}

function siteRow(site) {
  const [words, tone] = CONNECTION[site.state];
  const details = [site.protocol, site.issuer && `verified by ${site.issuer}`, site.expires && `certificate until ${day(site.expires)}`].filter(Boolean).join(", ");
  return el("div", { class: "v-row" },
    el("div", { class: "v-row__text" }, el("span", {}, site.host), details && el("small", {}, details),
      site.blocked === null ? null : el("small", {}, !site.protected ? "Tracking protection is off for this site" : site.blocked === 1 ? "1 tracker blocked" : `${number(site.blocked)} trackers blocked`)),
    mark(words, tone));
}

function settingRows(settings, extensions) {
  const kernel = settings.sandbox.kernel;
  return [
    row("HTTPS only", null, el("span", { class: "v-value" }, { all: "All windows", private: "Private windows", first: "Tried first", off: "Off" }[settings.httpsOnly]),
      button("Change", () => openPreferences("privacy-httpsonly"))),
    fact("Dangerous sites", LISTED[settings.malware]),
    fact("Dangerous downloads", LISTED[settings.downloads]),
    fact("Page sandbox", settings.sandbox.level > 0 && kernel !== false ? `Level ${settings.sandbox.level}` : settings.sandbox.level > 0 ? "Not verified" : "Off"),
    fact("Each site in its own process", settings.siteIsolation ? "On" : "Off"),
    fact("Revoked certificates", settings.ocsp ? "Checked" : "Not checked"),
    fact("Site lookups (DNS)", settings.dns === "encrypted" ? `Encrypted${settings.dnsProvider ? `, ${settings.dnsProvider}` : ""}` : settings.dns === "off" ? "Not encrypted by Vela" : "As the system decides"),
    row("Extensions", extensions === null ? NOT_READ : extensions.some(each => each.on && !each.signed) ? `Not signed: ${extensions.filter(each => each.on && !each.signed).map(each => each.name).join(", ")}` : null,
      el("span", { class: "v-value" }, extensions === null ? "" : `${number(extensions.filter(each => each.on).length)} on`),
      button("Manage", () => browserWindow().BrowserAddonUI.openAddonsMgr("addons://list/extension"))),
  ];
}

function permissionGroup(rows) {
  if (!rows) return group("Website permissions", el("p", { class: "v-empty" }, NOT_READ));
  const card = el("div", { class: "v-card" });
  const draw = list => card.replaceChildren(...(list.length ? list.map(each => row(each.site, `${each.label}: ${each.state}`,
    iconButton("close", `Remove ${each.label} for ${each.site}`, async () => {
      VelaSecurity.removePermission(each);
      draw(await VelaSecurity.permissions() ?? []);
      say(`${each.label} removed for ${each.site}.`, { label: "Undo", run: async () => { VelaSecurity.restorePermission(each); draw(await VelaSecurity.permissions() ?? []); } });
    }))) : [el("p", { class: "v-empty" }, "No site has a permission of its own.")]));
  draw(rows);
  return el("section", { class: "v-group" }, el("h2", {}, "Website permissions"), card);
}

function siteDataGroup() {
  const card = el("div", { class: "v-card" }, el("p", { class: "v-empty", role: "status" }, "Reading…"));
  let all = false;
  const load = async () => {
    const data = await VelaSecurity.siteData();
    if (!data) { card.replaceChildren(el("p", { class: "v-empty" }, NOT_READ)); return; }
    const total = data.sites.reduce((sum, each) => sum + each.usage, 0);
    const shown = all ? data.sites : data.sites.slice(0, 8);
    card.replaceChildren(
      row("All sites", data.cache === null ? null : `Cached pages and images: ${size(data.cache)}`, el("span", { class: "v-value" }, size(total)), button("Clear data…", () => openPreferences("privacy-sitedata"))),
      ...shown.map(each => row(each.site, [each.usage > 0 && size(each.usage), each.cookies > 0 && (each.cookies === 1 ? "1 cookie" : `${number(each.cookies)} cookies`)].filter(Boolean).join(", "),
        button("Remove", event => ask(event.currentTarget, `Remove what ${each.site} keeps here? You may be signed out of it.`, "Remove", async () => { await VelaSecurity.removeSiteData(each.site); say(`Data removed for ${each.site}.`); await load(); })))),
      data.sites.length > shown.length && el("div", { class: "v-row" }, button(`Show all ${number(data.sites.length)}`, () => { all = true; void load(); }, { class: "v-button v-button--quiet" })));
  };
  void load();
  return el("section", { class: "v-group" }, el("h2", {}, "Data kept by sites"), card);
}

// ---------- Reading list and notes ----------
const READING = { ready: "On", locked: "Your account is locked in ProairetOS.", "signed-out": "Sign in to ProairetOS to sync.", "no-mneme": "Add Mneme in ProairetOS to sync.", older: "This version of ProairetOS can’t sync these yet.", elsewhere: "Syncs in a ProairetOS session.", waiting: "Waiting for ProairetOS.", full: "There isn’t enough room on this device." };
const readingToggle = () => prefToggle("Keep them in Mneme", "vela.reading.sync", false, { disabled: !VelaBridge.app && !VelaReading.status.on,
  detail: VelaReading.status.on ? READING[VelaReading.status.state] ?? null : "They sync encrypted through your ProairetOS account. The saved text of pages stays on this device." });
async function readingList() {
  await VelaReading.ready();
  const browser = browserWindow();
  return [
    group(null,
      row("Pages to read", null, el("span", { class: "v-value" }, number(VelaReading.list("page").filter(each => !each.readAt).length)), button("Open", () => browser.velaShow("reading"))),
      row("Notes", null, el("span", { class: "v-value" }, number(VelaReading.list("note").length)), button("Open", () => browser.velaShow("reading", { tab: "notes" }))),
      prefToggle("Button in the toolbar", "vela.reading.button", false)),
    group("Sync", readingToggle()),
  ];
}
/** A saved page's own words, kept on this device. */
async function savedText(id) {
  await VelaReading.ready();
  const entry = VelaReading.of(id), words = entry && await VelaReading.words(id);
  if (!words) return [el("p", { class: "v-empty" }, "No saved text for this page.")];
  document.title = words.title || entry.title;
  const drawn = { h: text => el("h2", {}, text), p: text => el("p", {}, text), li: text => el("p", { class: "v-reading__item" }, text), pre: text => el("pre", {}, text) };
  return [
    el("div", { class: "v-bar" }, el("span", {}, [URL.parse(entry.url)?.host.replace(/^www\./, ""), words.by].filter(Boolean).join(", ")),
      button(entry.readAt ? "Move to To read" : "Mark read", async () => { await VelaReading.change(id, { readAt: entry.readAt ? 0 : Date.now() }); void draw(); }),
      button("Open page", () => browserWindow().openLinkIn(entry.url, "tab", { triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({}) }))),
    el("article", { class: "v-reading" }, ...words.parts.map(part => drawn[part.kind](part.text))),
  ];
}

// ---------- Keyboard ----------
function keyboard() {
  const owner = browserWindow();
  const keyButton = ({ id, name, text }) => {
    const press = button(text || "None", () => {
      press.toggleAttribute("data-listening", true);
      press.textContent = "Press keys";
    }, { class: "v-button v-key", "aria-label": `${name}: ${text || "none"}` });
    const stop = () => { if (press.hasAttribute("data-listening")) { press.removeAttribute("data-listening"); press.textContent = text || "None"; } };
    press.addEventListener("blur", stop);
    press.addEventListener("keydown", event => {
      if (!press.hasAttribute("data-listening")) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape" && !event.ctrlKey && !event.altKey) { stop(); return; }
      const value = VelaKeys.fromEvent(event);
      if (!value) return;
      const other = VelaKeys.taken(owner, id, value);
      stop();
      if (other?.reserved) { say("Vela can’t use those keys."); return; }
      const take = () => { if (other) VelaKeys.clear(other.id); VelaKeys.set(id, value); void draw(); };
      if (other) ask(press, `${other.name[0].toUpperCase()}${other.name.slice(1)} uses these keys. Use them for ${name} instead?`, "Replace", take); else take();
    });
    return press;
  };
  return [
    ...VelaKeys.list(owner).map(([title, keys]) => group(title, ...keys.map(each => row(each.name, null,
      each.changed && button("Reset", () => { VelaKeys.reset(each.id); void draw(); }, { class: "v-button v-button--quiet" }),
      each.text && iconButton("close", `Remove the shortcut of ${each.name}`, () => { VelaKeys.clear(each.id); void draw(); }, { title: "Remove shortcut" }),
      keyButton(each))))),
    group(null, row("All shortcuts", null, button("Open", () => owner.switchToTabHavingURI("about:keyboard", true, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() })))),
  ];
}

// ---------- Shown once, in a new profile ----------
async function welcome() {
  const { can } = await VelaBridge.about();
  const owner = browserWindow();
  return [
    group("Bring in", row("Bookmarks, passwords and history", "From another browser on this device, or a file.", button("Import", () => void VelaFirst.bringIn(owner)))),
    group("Appearance", choice("Colors", "vela.theme.colors", "system", [["system", VelaBridge.app ? "ProairetOS" : "System"], ["vela", "Vela"]]), defaultRow()),
    group("New tab page",
      prefToggle("Shortcuts", NEW_TAB + "feeds.topsites", true),
      prefToggle("Continue browsing", "vela.home.continue", false, { detail: "Tabs you closed lately and your last session, on this device." })),
    VelaBridge.app && group("ProairetOS",
      prefToggle("ProairetOS Hub in the toolbar", "vela.hub.show", true),
      prefToggle("Capture in the address bar", "vela.capture.button", true),
      can.includes("reading") && readingToggle(),
      row("Sync", "Bookmarks, preferences and what you choose, through your ProairetOS account.", button("Choose", () => { location.hash = "sync"; }))),
    group("Keyboard", ...[["vela-key-commands", "Commands and tabs"], ["focusURLBar", "Address bar"], ["key_restoreLastClosedTabOrWindowOrSession", "Reopen closed tab"]].filter(([id]) => VelaKeys.text(owner, id)).map(([id, name]) => row(name, null, el("kbd", {}, VelaKeys.text(owner, id))))),
    el("div", { class: "v-bar" }, el("span"), button("All settings", () => { location.hash = "appearance"; }, { class: "v-button v-button--quiet" }),
      button("Start browsing", () => { const tab = owner.gBrowser.selectedTab; owner.BrowserCommands.openTab(); owner.gBrowser.removeTab(tab); }, { class: "v-button v-button--main" })),
  ];
}

// ---------- The page ----------
const SECTIONS = {
  appearance: { name: "Appearance", icon: "palette", draw: appearance },
  tabs: { name: "Tabs and pages", icon: "split", draw: tabs },
  newtab: { name: "New tab page", icon: "new-tab", draw: newTab },
  reading: { name: "Reading list and notes", icon: "read", draw: readingList },
  keyboard: { name: "Keyboard shortcuts", icon: "keyboard", draw: keyboard },
  proairetos: { name: "ProairetOS", icon: "proairetos", draw: proairetos },
  sync: { name: "Sync", icon: "sync", draw: sync },
  security: { name: "Security and privacy", icon: "shield", draw: security },
};
/** Shown by address alone, without the list of places. */
const ALONE = {
  welcome: { name: "Welcome to Vela", draw: welcome },
  read: { draw: () => savedText(location.hash.slice("#read/".length)) },
};
const places = document.getElementById("places");
let shown = "";
let drawing = 0;
async function draw() {
  const wanted = location.hash.slice(1);
  const lone = wanted.split("/")[0], alone = Object.hasOwn(ALONE, lone) ? ALONE[lone] : null;
  const id = alone ? lone : Object.hasOwn(SECTIONS, wanted) ? wanted : Object.keys(SECTIONS)[0];
  const section = alone ?? SECTIONS[id];
  const mine = (drawing += 1);
  for (const link of places.querySelectorAll("a")) link.toggleAttribute("aria-current", link.dataset.id === id);
  const parts = await section.draw();
  if (mine !== drawing) return;
  const same = shown === id;
  const top = same ? page.scrollTop : 0;
  // A change drawn again is the same page: nothing moves in, and the keyboard keeps its place.
  const controls = () => [...page.querySelectorAll("button, input, select")];
  const held = same ? controls().indexOf(document.activeElement) : -1;
  page.toggleAttribute("data-same", same);
  document.body.toggleAttribute("data-alone", Boolean(alone));
  if (id !== "read") document.title = alone ? section.name : "Vela settings";
  page.replaceChildren(el("h1", {}, section.name ?? document.title), ...parts.filter(Boolean));
  page.scrollTop = top;
  page.dataset.section = id;
  shown = id;
  const next = held >= 0 ? controls()[Math.min(held, controls().length - 1)] : null;
  next?.focus({ preventScroll: true });
}
followColors();
places.append(el("h1", {}, "Vela"), ...Object.entries(SECTIONS).map(([id, each]) => el("a", { href: `#${id}`, "data-id": id }, icon(each.icon), el("span", {}, each.name))),
  el("button", { type: "button", class: "v-place", onclick: () => openPreferences() }, icon("settings"), el("span", {}, "Browser settings")));
window.addEventListener("hashchange", () => void draw());
window.addEventListener("unload", VelaSync.onChange(() => { if (shown === "sync") void draw(); }), { once: true });
let soon = 0;
const again = () => { if (shown && shown !== "security") { cancelAnimationFrame(soon); soon = requestAnimationFrame(() => void draw()); } };
watchPref("vela.", again);
watchPref(NEW_TAB, again);
window.addEventListener("unload", VelaReading.onChange(() => { if (["reading", "welcome"].includes(shown)) again(); }), { once: true });
void draw();
