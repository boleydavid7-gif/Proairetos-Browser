/* What Vela adds to the new tab page (Firefox's own page, styled by vela-home.css), all off until chosen:
 *   vela.home.continue    Continue browsing: tabs closed lately on this device, and the last session
 *   vela.home.devices     tabs open on another of the person's devices, from browser sync
 *   the widgets           what ProairetOS's Today shows (VelaWidgets.sys.mjs), chosen behind the page's pencil button
 *   vela.home.wallpaper   the wallpaper ProairetOS shows now
 *   vela.home.picture     a picture of the person's own, kept in the profile (vela-background.jpg), never sent anywhere
 * The page runs in a process of its own and can read neither, so this side hands it only what it draws
 * (VelaHomeChild.sys.mjs). A private window's page gets nothing about tabs, and its tabs are never listed.
 */
const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  PlacesUtils: "resource://gre/modules/PlacesUtils.sys.mjs",
  PrivateBrowsingUtils: "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
  SessionStore: "moz-src:///browser/components/sessionstore/SessionStore.sys.mjs",
  VelaBridge: "chrome://browser/content/vela/VelaBridge.sys.mjs",
  VelaHub: "chrome://browser/content/vela/VelaHub.sys.mjs",
  VelaWidgets: "chrome://browser/content/vela/VelaWidgets.sys.mjs",
  LAYOUT: "chrome://browser/content/vela/VelaWidgets.sys.mjs",
  arranged: "chrome://browser/content/vela/VelaWidgets.sys.mjs",
  readLayout: "chrome://browser/content/vela/VelaWidgets.sys.mjs",
  WIDGETS: "chrome://browser/content/vela/VelaWidgets.sys.mjs",
  VelaSync: "chrome://browser/content/vela/VelaSync.sys.mjs",
  whenWords: "chrome://browser/content/vela/VelaHub.sys.mjs",
  clearTimeout: "resource://gre/modules/Timer.sys.mjs",
  setTimeout: "resource://gre/modules/Timer.sys.mjs",
});
const CONTINUE = "vela.home.continue";
const WALLPAPER = "vela.home.wallpaper";
const OWN = "vela.home.picture";
const DEVICES = "vela.home.devices";
const UPCOMING = "vela.home.upcoming";
const HOME = "https://proairetos.com";
const CLOSED = "sessionstore-closed-objects-changed";
/** The page's colors decide the wallpaper's veil, so they are followed too. */
const WATCHED = ["vela.home.", "vela.theme."];
const MOST = 6;
const LOOK = 10000;
/** While the picture has not arrived yet. */
const SOON = 700;
const on = name => Services.prefs.getBoolPref(name, false);

const pages = new Set();
let timer = 0;
/** The picture as it was last read: `{ at, bytes }`. */
let picture = null;

const ownPath = () => PathUtils.join(PathUtils.profileDir, "vela-background.jpg");
async function ownPicture(since) {
  try {
    const { lastModified } = await IOUtils.stat(ownPath());
    return lastModified === since ? { at: since } : { at: lastModified, bytes: await IOUtils.read(ownPath()) };
  } catch {
    return null;
  }
}
let hasOwn = false;
/** The kind of picture `picture` is, so a change of kind never leaves the other one standing. */
let kind = "";
async function lookAtWallpaper() {
  const wanted = on(OWN) ? "picture" : on(WALLPAPER) ? "proairetos" : "";
  const since = wanted === kind ? picture?.at : undefined;
  const next = wanted === "picture" ? await ownPicture(since) : wanted ? await lazy.VelaBridge.wallpaper(since) : null;
  hasOwn = await IOUtils.exists(ownPath());
  kind = wanted;
  if (next && !next.bytes) return;
  if (!next && !picture) return;
  picture = next;
  for (const page of pages) void page.send();
}
const watcher = {
  observe(_subject, topic, name) {
    if (topic === "nsPref:changed" && (name === WALLPAPER || name === OWN)) {
      watch();
      void lookAtWallpaper().then(everyPage);
      return;
    }
    if (topic === "nsPref:changed") followOthers();
    // Recently closed tabs change only what a page that shows them draws.
    if (topic === CLOSED && !on(CONTINUE)) return;
    for (const page of pages) void page.send();
  },
};
let stopHub = null;
let stopSync = null;
let coming = null;
/** What this ProairetOS can do; asked again whenever a page opens. */
let can = [];
const everyPage = () => { for (const page of pages) void page.send(); };
/** Follows what is coming up and the other devices only while a page that is not private shows them. */
function followOthers() {
  const shown = [...pages].some(page => !page.isPrivate);
  if ((shown && on(UPCOMING)) !== Boolean(stopHub)) {
    stopHub = stopHub ? (stopHub(), null) : lazy.VelaHub.follow(value => { coming = value; for (const page of pages) void page.send(); });
    if (!stopHub) coming = null;
  }
  lazy.VelaWidgets.follow(shown ? lazy.WIDGETS.filter(each => each.file && can.includes(each.needs) && on(each.pref)).map(each => each.id) : [], everyPage);
  if ((shown && on(DEVICES)) !== Boolean(stopSync)) {
    stopSync = stopSync ? (stopSync(), null) : lazy.VelaSync.onChange(() => { for (const page of pages) void page.send(); });
  }
}
/** Looks for a new wallpaper only while a new tab page is open and shows it. */
function watch() {
  followOthers();
  const theirs = on(WALLPAPER) && !on(OWN) && Boolean(lazy.VelaBridge.folder);
  // Said each time a page opens: the choice may have been made with none open, or before ProairetOS had made its folder.
  void lazy.VelaBridge.wantWallpaper(theirs);
  const wanted = pages.size > 0 && theirs;
  if (pages.size && on(OWN)) void lookAtWallpaper();
  if (wanted === Boolean(timer)) return;
  if (!wanted) { lazy.clearTimeout(timer); timer = 0; return; }
  const next = async () => {
    await lookAtWallpaper();
    if (timer) timer = lazy.setTimeout(next, picture ? LOOK : SOON);
  };
  timer = lazy.setTimeout(next, 0);
}
/** The picture the person chose, at most 2560 px wide, written into the profile. False when it can't be read. */
async function keepPicture(window, path) {
  const bitmap = await window.createImageBitmap(new window.Blob([await IOUtils.read(path)]));
  const scale = Math.min(1, 2560 / Math.max(bitmap.width, bitmap.height));
  const canvas = new window.OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
  const draw = canvas.getContext("2d", { alpha: false });
  draw.imageSmoothingQuality = "high";
  draw.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.88 });
  await IOUtils.write(ownPath(), new Uint8Array(await blob.arrayBuffer()), { tmpPath: ownPath() + ".tmp" });
}
/** Whether a site's icon is all dark or all pale, so a card of the same shade would hide it. A picture with a ground of its own is neither. */
const dataOf = (window, blob) => new Promise((done, stop) => {
  const reader = new window.FileReader();
  reader.onload = () => done(reader.result);
  reader.onerror = () => stop(reader.error);
  reader.readAsDataURL(blob);
});
async function shadeOf(window, { source, page }) {
  const address = URL.parse(String(source));
  const own = ["chrome:", "resource:", "data:", "page-icon:"].includes(address?.protocol) ? address.href : await iconOf(String(page));
  if (!own) return null;
  // An image element, since createImageBitmap cannot read an SVG, which many sites' icons are.
  const kept = own.startsWith("data:") ? own : await dataOf(window, await (await fetch(own)).blob());
  const image = new window.Image();
  image.src = kept;
  await image.decode();
  const canvas = new window.OffscreenCanvas(24, 24);
  const draw = canvas.getContext("2d", { willReadFrequently: true });
  draw.drawImage(image, 0, 0, 24, 24);
  const { data } = draw.getImageData(0, 0, 24, 24);
  let seen = 0, dark = 0, pale = 0;
  for (let at = 0; at < data.length; at += 4) {
    if (data[at + 3] < 128) continue;
    const light = (0.2126 * data[at] + 0.7152 * data[at + 1] + 0.0722 * data[at + 2]) / 255;
    seen++;
    if (light < 0.32) dark++; else if (light > 0.86) pale++;
  }
  // Nine tenths filled is a picture with a ground: a dark square is seen by its shape in light and its mark in dark.
  if (!seen || seen > 520) return null;
  return dark / seen > 0.8 ? "dark" : pale / seen > 0.8 ? "pale" : null;
}

/** The last address of a closed tab, when it is a site's. */
function lastPage(tab) {
  const entries = tab.state?.entries ?? [];
  const entry = entries[Math.min(entries.length, tab.state?.index || entries.length) - 1];
  const url = URL.parse(entry?.url ?? "");
  return url && ["http:", "https:"].includes(url.protocol) ? { url, title: tab.title || entry.title || url.hostname } : null;
}
async function iconOf(href) {
  try {
    const { rawData, mimeType } = await lazy.PlacesUtils.favicons.getFaviconForPage(Services.io.newURI(href), 32);
    if (!rawData?.length || rawData.length > 65536 || !/^image\/(?:png|jpeg|gif|webp|svg\+xml|x-icon)$/.test(mimeType)) return null;
    let text = "";
    for (const byte of rawData) text += String.fromCharCode(byte);
    return `data:${mimeType};base64,${btoa(text)}`;
  } catch {
    return null;
  }
}
/** The newest closed tabs of the windows that are not private, one a page. */
export async function closedTabs(window) {
  // Firefox takes the window in front for the private or not of it, so it is told which window, and every tab is looked at too.
  const tabs = lazy.SessionStore.getClosedTabData({ sourceWindow: window, closedTabsFromAllWindows: true }).filter(tab => !tab.state?.isPrivate).sort((a, b) => b.closedAt - a.closedAt);
  const found = new Map();
  for (const tab of tabs) {
    const page = lastPage(tab);
    if (page && !found.has(page.url.href)) found.set(page.url.href, { id: tab.closedId, title: page.title.slice(0, 200), host: page.url.host.replace(/^www\./, ""), href: page.url.href });
    if (found.size === MOST) break;
  }
  return Promise.all([...found.values()].map(async ({ href, ...tab }) => ({ ...tab, icon: await iconOf(href) })));
}

/** The newest tabs of the device used last. */
async function deviceTabs() {
  const { on: syncing, devices } = lazy.VelaSync.status;
  const device = syncing ? devices.filter(each => each.windows.length).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0] : null;
  if (!device) return null;
  const tabs = device.windows.flatMap(window => window.tabs).slice(0, MOST);
  return { name: device.name, tabs: await Promise.all(tabs.map(async tab => ({ id: tab.url, title: tab.title || tab.url, host: URL.parse(tab.url)?.host.replace(/^www\./, "") ?? "", icon: await iconOf(tab.url) }))) };
}

export class VelaHomeParent extends JSWindowActorParent {
  /** The picture this page already has. */
  #given = 0;

  get #window() { return this.browsingContext?.top.embedderElement?.ownerDocument.defaultView ?? null; }
  get isPrivate() { return this.#private; }
  get #private() { return !this.#window || lazy.PrivateBrowsingUtils.isWindowPrivate(this.#window); }

  actorCreated() {
    if (!pages.size) {
      for (const name of WATCHED) Services.prefs.addObserver(name, watcher);
      Services.obs.addObserver(watcher, CLOSED);
    }
    pages.add(this);
    watch();
    void lazy.VelaBridge.about().then(about => {
      if (about.can.join() === can.join()) return;
      can = about.can;
      followOthers();
      everyPage();
    });
  }
  didDestroy() {
    if (!pages.delete(this)) return;
    if (pages.size) return;
    for (const name of WATCHED) Services.prefs.removeObserver(name, watcher);
    Services.obs.removeObserver(watcher, CLOSED);
    watch();
  }
  async #what() {
    const tabs = on(CONTINUE) && !this.#private;
    const resume = tabs ? { tabs: await closedTabs(this.browsingContext.topChromeWindow), session: lazy.SessionStore.canRestoreLastSession } : null;
    const wallpaper = !(on(WALLPAPER) || on(OWN)) || !picture ? null : picture.at === this.#given ? { at: picture.at } : picture;
    this.#given = wallpaper?.at ?? 0;
    const device = on(DEVICES) && !this.#private ? await deviceTabs() : null;
    const background = { chosen: on(OWN) ? "picture" : on(WALLPAPER) ? "proairetos" : "color", proairetos: Boolean(lazy.VelaBridge.app) && can.includes("wallpaper"), picture: hasOwn, waiting: !picture };
    return { resume, device, wallpaper, background, ...this.#widgets() };
  }
  /** The widgets shown, and the ones that can be chosen. An account that is locked or signed out shows none. */
  #widgets() {
    if (this.#private || !lazy.VelaBridge.app) return { widgets: [], choices: [] };
    const possible = lazy.WIDGETS.filter(each => can.includes(each.needs));
    const open = account => ["signed-in", "local"].includes(account);
    const { last } = lazy.VelaWidgets;
    const widgets = [];
    const kept = Services.prefs.getStringPref(lazy.LAYOUT, "");
    const layout = lazy.readLayout(kept);
    for (const { id, title, pref, file } of possible) {
      const column = layout.columns.findIndex(each => each.includes(id));
      if (!on(pref)) continue;
      if (id === "capture") widgets.push({ id, title, column, kinds: can.includes("capture-all") });
      else if (id === "day" && open(coming?.account)) {
        widgets.push({ id, title, column, rows: (coming.next ?? []).slice(0, 6),
          empty: coming.next === null ? "Couldn’t read your schedule." : coming.whole ? "Nothing in the next 24 hours." : "Part of your schedule couldn’t be read." });
      } else if (file && open(last?.account) && id in last) {
        const value = last[id];
        if (id === "weather") widgets.push({ id, title, column, weather: value && value !== "off" ? value : null, empty: value === "off" ? "Weather is off in ProairetOS." : "No reading yet." });
        else widgets.push({ id, title, column, rows: value ?? [], empty: value ? { todo: "Nothing chosen for today.", practices: "No practices on Today.", attention: "Nothing right now." }[id] : "Couldn’t read this." });
      }
    }
    const place = ({ id }) => layout.columns.flat().indexOf(id);
    widgets.sort((a, b) => place(a) - place(b));
    return { widgets, layout: { heights: layout.heights, widths: layout.widths, kept }, choices: possible.map(({ id, title, pref }) => ({ id, title, on: on(pref) })) };
  }
  /** Opens what a widget's row or heading stands for. The page says which row; the address is ProairetOS's own. */
  #openWidget({ id, at, add }) {
    const row = ["practices", "attention"].includes(id) && lazy.VelaWidgets.last?.[id]?.[at];
    const address = row ? HOME + (add ? row.add : row.open) : HOME + (id === "day" ? "/calendar" : "/");
    const window = this.#window;
    if (row && !(add ? row.add : row.open)) return;
    void lazy.VelaBridge.open(address).then(opened => { if (!opened) window?.velaNotOpened?.(address); });
  }
  #token = "";
  #words = "";
  /** Words from Quick capture. The same words tried again are the same capture, so they are kept once. */
  async #capture({ title, kind = null }) {
    const text = String(title ?? "").trim().slice(0, 500);
    if (!text) return "empty";
    if (![null, "do", "remember", "concern", "idea", "feeling", "grateful"].includes(kind)) return "empty";
    if (kind + text !== this.#words) { this.#words = kind + text; this.#token = lazy.VelaHub.newToken(); }
    const why = await lazy.VelaHub.capture(this.#token, { kind, title: text });
    if (!why) this.#words = "";
    return why;
  }
  async #checkOff({ id, done }) {
    if (typeof id !== "string" || typeof done !== "boolean") return "unavailable";
    const why = await lazy.VelaHub.ask({ what: "todo", id, done }, 8000);
    void lazy.VelaWidgets.look();
    return why;
  }
  /** Chooses the page's background. A picture of one's own is asked for when there is none yet, or for another. */
  async #setBackground({ id, another }) {
    const window = this.#window;
    if (id === "picture" && (another || !(await IOUtils.exists(ownPath())))) {
      const picker = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
      picker.init(window.browsingContext, "Your picture", Ci.nsIFilePicker.modeOpen);
      picker.appendFilters(Ci.nsIFilePicker.filterImages);
      const done = await new Promise(resolve => picker.open(resolve));
      if (done !== Ci.nsIFilePicker.returnOK) return;
      try { await keepPicture(window, picker.file.path); } catch (error) {
        console.warn("Vela: that picture could not be opened", error);
        window.velaSay?.("Couldn’t open that picture.");
        return;
      }
    }
    if (!["color", "proairetos", "picture"].includes(id)) return;
    Services.prefs.setBoolPref(WALLPAPER, id === "proairetos");
    Services.prefs.setBoolPref(OWN, id === "picture");
    await lookAtWallpaper();
    everyPage();
  }
  async send() {
    try { this.sendAsyncMessage("VelaHome:Show", await this.#what()); } catch { /* The page closed meanwhile. */ }
  }
  receiveMessage({ name, data }) {
    if (name === "VelaHome:Read") return this.#what();
    const window = this.#window;
    if (!window) return null;
    if (name === "VelaHome:Icon") return shadeOf(window, data ?? {}).catch(() => null);
    if (this.#private) return null;
    if (name === "VelaHome:Background") { void this.#setBackground(data ?? {}); return null; }
    const widget = lazy.WIDGETS.find(each => each.id === data?.id);
    if (name === "VelaHome:Choose" && widget) Services.prefs.setBoolPref(widget.pref, data.on === true);
    if (name === "VelaHome:Arrange" && data) {
      const next = typeof data.kept === "string" ? data.kept && JSON.stringify(lazy.readLayout(data.kept)) : JSON.stringify(lazy.arranged(lazy.readLayout(Services.prefs.getStringPref(lazy.LAYOUT, "")), data));
      if (next) Services.prefs.setStringPref(lazy.LAYOUT, next); else Services.prefs.clearUserPref(lazy.LAYOUT);
    }
    if (name === "VelaHome:OpenWidget" && widget && on(widget.pref)) this.#openWidget(data);
    if (name === "VelaHome:Capture") return this.#capture(data ?? {});
    if (name === "VelaHome:CheckOff") return this.#checkOff(data ?? {});
    // Only a tab that device still shows; the page cannot name an address of its own.
    if (name === "VelaHome:OpenDevice" && on(DEVICES)) {
      const tab = lazy.VelaSync.status.devices.flatMap(each => each.windows.flatMap(one => one.tabs)).find(each => each.url === data?.id);
      if (tab) lazy.VelaSync.openTabs(window, [tab]);
    }
    if (!on(CONTINUE)) return null;
    if (name === "VelaHome:Reopen" && Number.isInteger(data?.id)) lazy.SessionStore.undoCloseById(data.id, false, window);
    if (name === "VelaHome:RestoreSession" && lazy.SessionStore.canRestoreLastSession) void lazy.SessionStore.restoreLastSession();
    return null;
  }
}

export const VelaHome = {
  register() {
    if (this._registered) return;
    this._registered = true;
    ChromeUtils.registerWindowActor("VelaHome", {
      parent: { esModuleURI: "chrome://browser/content/vela/VelaHome.sys.mjs" },
      child: { esModuleURI: "chrome://browser/content/vela/VelaHomeChild.sys.mjs", events: { DOMContentLoaded: {} } },
      matches: ["about:home", "about:newtab"],
      remoteTypes: ["privilegedabout"],
    });
    if (on(WALLPAPER)) void lazy.VelaBridge.wantWallpaper(true);
  },
};
