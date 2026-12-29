/* about:vela. Each section reads what it shows when it opens and again on the actions in it; nothing is kept here. */
import { el, icon, button, iconButton, browserWindow, say, ask, followColors, watchPref, size, number } from "chrome://browser/content/vela/dom.js";

const { VelaBridge } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaBridge.sys.mjs");
const { VelaSecurity } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaSecurity.sys.mjs");
const { VelaHome } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaHome.sys.mjs");
const { DESTINATIONS, railItems, setRailItems, moveRailItem } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaRail.sys.mjs");
const { VelaSync } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaSync.sys.mjs");

const page = document.getElementById("page");
const day = time => new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(time);
const moment = time => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(time);

// ---------- Parts ----------
const group = (title, ...rows) => el("section", { class: "v-group" }, title && el("h2", {}, title), el("div", { class: "v-card" }, ...rows));
const row = (title, detail, ...end) => el("div", { class: "v-row" }, el("div", { class: "v-row__text" }, el("span", {}, title), detail && el("small", {}, detail)), ...end);
const fact = (title, value) => row(title, null, el("span", { class: "v-value" }, value));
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
      prefToggle("Tab details on pointing", "vela.tabs.hoverPreview", true),
      prefToggle("Floating find bar", "vela.mods.findbar", true),
      prefToggle("Vela address bar results", "vela.mods.urlbar", true),
      prefToggle("Vela menus", "vela.mods.menus", true)),
  ];
}

// ---------- Sidebar ----------
function sidebar() {
  const items = railItems();
  const off = DESTINATIONS.filter(each => !items.includes(each.id));
  const on = name => Services.prefs.getBoolPref("vela.rail." + name, false);
  const move = (id, to) => {
    moveRailItem(id, to);
    // The list is drawn again; the keyboard stays with the place that moved.
    focusAfter = `[data-place="${id}"] button:not(:disabled)`;
  };
  return [
    group("Layout",
      toggle("Show sidebar", { on: !on("hidden"), set: value => Services.prefs.setBoolPref("vela.rail.hidden", !value) }),
      prefToggle("Expanded, with names beside the icons", "vela.rail.expanded", false, { disabled: on("hidden") }),
      prefToggle("Names under the icons", "vela.rail.labels", false, { disabled: on("hidden") || on("expanded") })),
    group("In the sidebar", ...(items.length ? items.map((id, at) => {
      const place = DESTINATIONS.find(each => each.id === id);
      return el("div", { class: "v-row", "data-place": id }, icon(place.icon), el("span", { class: "v-row__text" }, place.name),
        iconButton("chevron-up", `Move ${place.name} up`, () => move(id, at - 1), { disabled: at === 0 }),
        iconButton("chevron-down", `Move ${place.name} down`, () => move(id, at + 1), { disabled: at === items.length - 1 }),
        button("Remove", () => setRailItems(items.filter(each => each !== id)), { "aria-label": `Remove ${place.name}` }));
    }) : [el("p", { class: "v-empty" }, "Nothing but Vela settings.")])),
    off.length > 0 && group("Not in the sidebar", ...off.map(place => el("div", { class: "v-row" }, icon(place.icon), el("span", { class: "v-row__text" }, place.name),
      button("Add", () => setRailItems([...items, place.id]), { "aria-label": `Add ${place.name}` })))),
    el("p", {}, button("Restore defaults", () => {
      const before = JSON.stringify(items);
      Services.prefs.clearUserPref("vela.rail.items");
      if (JSON.stringify(railItems()) !== before) say("Sidebar restored.", { label: "Undo", run: () => setRailItems(JSON.parse(before)) });
    })),
  ];
}

// ---------- New tab page ----------
const NEW_TAB = "browser.newtabpage.activity-stream.";
async function newTab() {
  const picture = await VelaHome.hasWallpaper();
  return [
    group("Sections",
      prefToggle("Search", NEW_TAB + "showSearch", true),
      prefToggle("Shortcuts", NEW_TAB + "feeds.topsites", true),
      prefToggle("Continue browsing", "vela.home.continue", false, { detail: "Tabs you closed lately and your last session, on this device." })),
    group("Shortcuts", el("label", { class: "v-row" }, el("span", { class: "v-row__text" }, "Rows"),
      el("select", { class: "v-select", onchange: event => Services.prefs.setIntPref(NEW_TAB + "topSitesRows", Number(event.target.value)) },
        ...[1, 2, 3, 4].map(rows => el("option", { value: String(rows), selected: rows === Services.prefs.getIntPref(NEW_TAB + "topSitesRows", 1) }, String(rows)))))),
    group("Background", prefToggle("ProairetOS wallpaper", "vela.home.wallpaper", false, { disabled: !picture,
      detail: picture ? null : VelaBridge.app ? "Not in this version of ProairetOS." : "Vela isn’t running in a ProairetOS session on this device." })),
  ];
}

// ---------- ProairetOS ----------
async function proairetos() {
  const here = Boolean(VelaBridge.app);
  const { can } = await VelaBridge.about();
  return [
    here ? null : el("p", { class: "v-note" }, "Vela isn’t running in a ProairetOS session on this device, so its pages open in Vela."),
    group("Proairetos pages",
      prefToggle("Open in ProairetOS", "vela.proairetos.openInApp", true, { disabled: !here, detail: "Pages in private windows always open in Vela." }),
      here && fact("If ProairetOS doesn’t open a page", "It opens in Vela")),
    group("Page menu",
      prefToggle("Send to Capture", "vela.proairetos.capture", true),
      prefToggle("Save to Mneme", "vela.proairetos.mneme", true)),
    here && group("ProairetOS on this device",
      fact("Confirms that a page opened", can.includes("answer") ? "Yes" : "Not in this version"),
      row("Settings and Updates", null, button("Open settings", () => openPlace("/settings")))),
  ];
}
async function openPlace(path) {
  if (!(await VelaBridge.open("https://proairetos.com" + path))) say("Couldn’t open ProairetOS.");
}

// ---------- Sync ----------
const SYNC_NAMES = {
  bookmarks: ["Bookmarks"], shortcuts: ["Shortcuts", "On the new tab page"], preferences: ["Preferences", "Appearance, sidebar and new tab page"],
  workspaces: ["Workspaces", "Names, icons and order"], tabs: ["Open tabs", "Shown on your other devices"],
};
const SYNC_STATE = {
  waiting: "Waiting for ProairetOS", "signed-out": "Sign in to ProairetOS to sync", locked: "Unlock your account in ProairetOS to sync",
  local: "Your account keeps its data on this device only", paused: "Browser sync is off in ProairetOS",
  "other-account": "A different account is signed in to ProairetOS. Turn sync off and on to use it here.", "too-large": "There is too much to sync",
};
function sync() {
  const status = VelaSync.status;
  if (status.unavailable) {
    return [el("p", { class: "v-note" }, status.unavailable === "private" ? "Sync is off while Vela always uses private browsing."
      : "Sync uses the account that is signed in to ProairetOS on this device. Vela isn’t running in a ProairetOS session.")];
  }
  const state = !status.on ? null : status.error ?? SYNC_STATE[status.state] ?? (status.lastRun ? `Last synced ${moment(status.lastRun)}` : "Syncing");
  return [
    group(null,
      toggle("Sync this browser", { on: status.on, detail: "Uses your ProairetOS account. Encrypted on this device before it is stored. Private windows are never included.",
        set: on => Services.prefs.setBoolPref("vela.sync.enabled", on) }),
      state && row(state, status.held.length ? `Much of what was here is missing (${status.held.map(kind => SYNC_NAMES[kind][0].toLowerCase()).join(", ")}), so nothing was removed from your account.` : null,
        button("Sync now", () => { void VelaSync.run(); }))),
    status.on && group("What to sync", ...Object.entries(SYNC_NAMES).map(([kind, [name, detail]]) =>
      prefToggle(name, "vela.sync." + kind, true, { detail }))),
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
      : checked.state === "available" && typeof checked.version === "string" ? `${checked.version.slice(0, 60)} is available`
        : `Couldn’t be checked, ${moment(checked.at)}`;
  return group("Vela",
    ...(version ? [fact("Version", version.package || `Preview of ${version.engine}`), fact("Browser engine", `Firefox ${version.firefox}`)] : [fact("Version", NOT_READ)]),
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

// ---------- The page ----------
const SECTIONS = {
  appearance: { name: "Appearance", icon: "palette", draw: appearance },
  sidebar: { name: "Sidebar", icon: "sidebar", draw: sidebar },
  newtab: { name: "New tab page", icon: "new-tab", draw: newTab },
  proairetos: { name: "ProairetOS", icon: "grid", draw: proairetos },
  sync: { name: "Sync", icon: "sync", draw: sync },
  security: { name: "Security and privacy", icon: "shield", draw: security },
};
const places = document.getElementById("places");
let shown = "";
let drawing = 0;
let focusAfter = null;
async function draw() {
  const wanted = location.hash.slice(1);
  const id = Object.hasOwn(SECTIONS, wanted) ? wanted : Object.keys(SECTIONS)[0];
  const mine = (drawing += 1);
  for (const link of places.querySelectorAll("a")) link.toggleAttribute("aria-current", link.dataset.id === id);
  const parts = await SECTIONS[id].draw();
  if (mine !== drawing) return;
  const same = shown === id;
  const top = same ? page.scrollTop : 0;
  // A change drawn again is the same page: nothing moves in, and the keyboard keeps its place.
  const controls = () => [...page.querySelectorAll("button, input, select")];
  const held = same ? controls().indexOf(document.activeElement) : -1;
  page.toggleAttribute("data-same", same);
  page.replaceChildren(el("h1", {}, SECTIONS[id].name), ...parts.filter(Boolean));
  page.scrollTop = top;
  page.dataset.section = id;
  shown = id;
  const next = focusAfter ? page.querySelector(focusAfter) : held >= 0 ? controls()[Math.min(held, controls().length - 1)] : null;
  focusAfter = null;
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
void draw();
