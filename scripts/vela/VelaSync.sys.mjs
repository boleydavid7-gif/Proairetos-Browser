/* Vela's sync, through the ProairetOS account that is signed in on this device. Off until the person turns it on.
 *
 * Vela has no account and no sign-in of its own. It keeps one small file in the private folder it shares with
 * ProairetOS (VelaBridge.sys.mjs), and ProairetOS syncs what is in it with everything else of the account: sealed with
 * the account's key before it leaves the device, into whichever storage the person chose, or not at all while the
 * account keeps things on this device only. Each device writes only its own copy, and every device works the same
 * result out of all of them:
 *
 *   entries   key -> { t: when it changed, v: value } or { t, d: 1 } once removed. The newest change wins.
 *             b:<guid> a bookmark or folder, o:<guid> a folder's order, s:pinned the new tab page's shortcuts,
 *             p:<name> one of Vela's settings, w:<uuid> a space's name, icon and place, n: u: c:<uuid> its note, saved
 *             websites and captures (VelaSpaces.sys.mjs)
 *   tabs      this device's open tabs, shown on the other devices and opened there only when asked, and the pages the
 *             person sent from here to one of them (`sent`, a week)
 *   history   only when turned on for itself: the last 30 days' pages visited on this device, at most once every five
 *             minutes, and the ones removed here. Clearing all history here leaves the other devices' alone
 *
 * Private windows are never read. What a removal elsewhere may do here is limited: a workspace that still has tabs, or a
 * folder that still has bookmarks, stays; and when much of what was here is suddenly gone, nothing is removed from
 * the account (`held`). Data already in the profile is only ever added to, updated or removed item by item.
 */
import { setTimeout, clearTimeout } from "resource://gre/modules/Timer.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  AboutNewTab: "resource:///modules/AboutNewTab.sys.mjs",
  AsyncShutdown: "resource://gre/modules/AsyncShutdown.sys.mjs",
  NewTabUtils: "resource://gre/modules/NewTabUtils.sys.mjs",
  PlacesUtils: "resource://gre/modules/PlacesUtils.sys.mjs",
  PrivateBrowsingUtils: "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
  VelaBridge: "chrome://browser/content/vela/VelaBridge.sys.mjs",
  VelaHub: "chrome://browser/content/vela/VelaHub.sys.mjs",
  VelaSpaces: "chrome://browser/content/vela/VelaSpaces.sys.mjs",
});

const ON = "vela.sync.enabled";
export const KINDS = ["bookmarks", "shortcuts", "preferences", "workspaces", "tabs", "history"];
const PINNED = "browser.newtabpage.pinned";
const SPACE_ICON = /^chrome:\/\/browser\/skin\/zen-icons\/selectable\/[\w-]+\.svg$/;
const GUID = /^[A-Za-z0-9_-]{12}$/;
const UUID = /^\{?[0-9a-fA-F-]{36}\}?$/;
const DAY = 86400000;
const WEEK = 7 * DAY;
const HISTORY = { days: 30, most: 1500, every: 300000 };
const FORGET_AFTER = 180 * 86400000;
const TICK = 15000;
const SETTLE = 4000;
const LIMIT = 4 * 1024 * 1024;

const oneOf = (...values) => value => values.includes(value);
/** The settings that sync: how Vela looks and is arranged. Nothing about security, privacy, sites or this device. */
export const SETTINGS = {
  "vela.theme.colors": ["string", oneOf("vela", "system")],
  "vela.tabs.hoverPreview": ["bool"], "vela.tabs.hoverPicture": ["bool"], "vela.tabs.splitButton": ["bool"],
  "vela.mods.findbar": ["bool"],
  "vela.mods.urlbar": ["bool"],
  "vela.mods.menus": ["bool"],
  "vela.proairetos.openInApp": ["bool"],
  "vela.proairetos.capture": ["bool"],
  "vela.proairetos.mneme": ["bool"],
  "vela.proairetos.notepad": ["bool"],
  "vela.proairetos.send": ["bool"],
  "vela.proairetos.files": ["bool"],
  "vela.proairetos.calendar": ["bool"],
  "vela.proairetos.websites": ["bool"],
  "vela.open.defaultApps": ["bool"],
  "vela.hub.show": ["bool"],
  "vela.hub.upcoming": ["bool"],
  "vela.capture.button": ["bool"],
  "vela.home.continue": ["bool"],
  "vela.home.devices": ["bool"],
  "vela.home.upcoming": ["bool"],
  "vela.home.weather": ["bool"],
  "vela.home.todo": ["bool"],
  "vela.home.capture": ["bool"],
  "vela.home.practices": ["bool"],
  "vela.home.attention": ["bool"],
  "browser.newtabpage.activity-stream.feeds.topsites": ["bool"],
  "browser.newtabpage.activity-stream.showSearch": ["bool"],
  "vela.home.layout": ["string"],
  "vela.home.wallpaper": ["bool"],
};

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const webAddress = spec => {
  if (typeof spec !== "string" || spec.length > 4096) return null;
  const url = URL.parse(spec);
  return url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
};
const words = (value, most) => typeof value === "string" ? value.slice(0, most) : "";

/** The newest copy of every key among all devices' entries. Later wins; at the same moment the larger text does, so
 *  every device settles on the same one. A time far ahead of this device's clock counts as now. */
export function mergeEntries(lists, now = Date.now()) {
  const merged = new Map();
  for (const entries of lists) {
    for (const [key, entry] of Object.entries(entries ?? {})) {
      if (!entry || typeof entry.t !== "number" || !Number.isFinite(entry.t) || key.length > 200) continue;
      const each = { ...entry, t: Math.min(entry.t, now + 300000) };
      const known = merged.get(key);
      if (!known || each.t > known.t || (each.t === known.t && JSON.stringify(each) > JSON.stringify(known))) merged.set(key, each);
    }
  }
  return merged;
}

/** What this device's own changes since the last look are, put into its entries. Pure; `seen` is what was here then. */
export function noteLocal({ entries, seen, now, local, kindOf, dates = {}, joined }) {
  const next = { ...entries };
  const changed = [];
  const gone = Object.keys(seen).filter(key => local.has(kindOf(key)) && !(key in local.get(kindOf(key))));
  const held = new Set();
  for (const [kind, values] of local) {
    const mine = Object.keys(seen).filter(key => kindOf(key) === kind);
    const lost = gone.filter(key => kindOf(key) === kind);
    // A great part of a kind vanishing at once is more likely a damaged or replaced profile than a wish.
    if (lost.length > 20 && lost.length > mine.length / 2) { held.add(kind); continue; }
    for (const key of lost) { next[key] = { t: Math.max(now, (entries[key]?.t ?? 0) + 1), d: 1 }; changed.push(key); }
    for (const [key, value] of Object.entries(values)) {
      if (key in seen && same(seen[key], value)) continue;
      // The first time a kind is read, what is here is not a change made now: the account's own copy comes first.
      const at = key in seen || joined.has(kind) ? Math.max(now, (entries[key]?.t ?? 0) + 1) : dates[key] ?? 1;
      if (!(key in seen) && !joined.has(kind) && entries[key]) continue;
      next[key] = { t: at, v: value };
      changed.push(key);
    }
  }
  return { entries: next, changed, held };
}

const KIND_OF = { b: "bookmarks", o: "bookmarks", s: "shortcuts", p: "preferences", w: "workspaces", n: "workspaces", u: "workspaces", c: "workspaces" };
const SPACE_PARTS = { n: "note", u: "sites", c: "captures" };
export const kindOf = key => KIND_OF[key[0]];

class Sync {
  #state = null;
  #running = null;
  #again = false;
  #timer = 0;
  #tick = 0;
  #started = false;
  #applying = false;
  #inAt = 0;
  #outText = { data: "", tabs: "", history: "" };
  #tabsAt = 0;
  #listeners = new Set();
  #report = { held: [], devices: [], inbox: [], state: "off", lastRun: null, trouble: null, error: null };
  #past = null;
  #pastOut = null;
  #pastAt = 0;
  #blockerAdded = false;

  get on() { return Services.prefs.getBoolPref(ON, false); }
  kindOn(kind) { return Services.prefs.getBoolPref("vela.sync." + kind, kind !== "history"); }
  /** Why sync cannot run here, or null. */
  get unavailable() {
    if (lazy.PrivateBrowsingUtils.permanentPrivateBrowsing) return "private";
    if (!lazy.VelaBridge.app) return "no-app";
    if (!lazy.VelaBridge.folder) return "no-folder";
    return null;
  }
  /** What the settings page shows: only what was read and done. */
  get status() { return { on: this.on, unavailable: this.unavailable, ...this.#report }; }
  onChange(listener) { this.#listeners.add(listener); return () => this.#listeners.delete(listener); }
  #tell() { for (const listener of this.#listeners) { try { listener(this.status); } catch (error) { console.error(error); } } }

  #path(name) { return PathUtils.join(PathUtils.profileDir, name); }
  async #load() {
    if (this.#state) return this.#state;
    let stored = null;
    try { stored = await IOUtils.readJSON(this.#path("vela-sync.json")); } catch { /* The first time, or unreadable: joined afresh. */ }
    const valid = stored?.format === 1 && GUID_DEVICE.test(stored.device);
    // A setting this version no longer has was not removed by the person: it is left as it is for devices that still have it.
    for (const key of Object.keys(stored?.seen ?? {})) if (key.startsWith("p:") && !SETTINGS[key.slice(2)]) delete stored.seen[key];
    this.#state = valid
      ? { format: 1, device: stored.device, entries: stored.entries ?? {}, seen: stored.seen ?? {}, alias: stored.alias ?? {}, joined: stored.joined ?? [], account: stored.account ?? null, sent: stored.sent ?? [], got: stored.got ?? {}, inbox: stored.inbox ?? [] }
      : { format: 1, device: Services.uuid.generateUUID().toString().slice(1, -1), entries: {}, seen: {}, alias: {}, joined: [], account: null, sent: [], got: {}, inbox: [] };
    return this.#state;
  }
  async #save() { await IOUtils.writeJSON(this.#path("vela-sync.json"), this.#state, { tmpPath: this.#path("vela-sync.json.tmp") }); }

  /** Called by the first window. Does nothing but watch the switch until sync is turned on. */
  start() {
    if (this.#started) return;
    this.#started = true;
    Services.prefs.addObserver("vela.sync.", () => this.#follow());
    this.#follow();
  }
  #follow() {
    if (this.on && !this.unavailable) this.#listen(); else void this.#stop();
    this.#tell();
  }
  /** What the person changed in the bookmarks since the running look began: sync marks its own changes as sync's. */
  #touched = new Set();
  #placesListener = events => {
    for (const event of events) {
      if (event.type === "page-visited" || event.type === "page-removed" || event.type === "history-cleared") { void this.#pastChanged(event); continue; }
      if (event.source === lazy.PlacesUtils.bookmarks.SOURCES.SYNC) continue;
      for (const guid of [event.guid, event.parentGuid, event.oldParentGuid]) if (guid) this.#touched.add(guid);
      this.soon();
    }
  };
  #prefObserver = { observe: () => { if (!this.#applying) this.soon(); } };
  #listening = false;
  #spacesOff = null;
  #listen() {
    if (!this.#listening) {
      this.#listening = true;
      lazy.PlacesUtils.observers.addListener(PLACES_EVENTS, this.#placesListener);
      for (const name of [PINNED, ...Object.keys(SETTINGS)]) Services.prefs.addObserver(name, this.#prefObserver);
      this.#spacesOff = lazy.VelaSpaces.onChange(({ from }) => { if (from !== "sync") this.soon(); });
      if (!this.#blockerAdded) {
        this.#blockerAdded = true;
        lazy.AsyncShutdown.profileBeforeChange.addBlocker("Vela: finish the sync that is running", () => { this.#pause(); return this.#running; });
      }
    }
    this.soon(500);
  }
  #pause() {
    clearTimeout(this.#timer); clearTimeout(this.#tick);
    this.#timer = this.#tick = 0;
    if (!this.#listening) return;
    this.#listening = false;
    this.#spacesOff?.();
    lazy.PlacesUtils.observers.removeListener(PLACES_EVENTS, this.#placesListener);
    for (const name of [PINNED, ...Object.keys(SETTINGS)]) Services.prefs.removeObserver(name, this.#prefObserver);
  }
  /** Turned off: ProairetOS is told to take this device's copy off the account. What is in the browser stays. */
  async #stop() {
    const was = this.#listening;
    this.#pause();
    this.#report = { held: [], devices: [], inbox: [], state: "off", lastRun: null, trouble: null, error: null };
    if (!was || this.on) return;
    try {
      await this.#running;
      const { device, alias } = await this.#load();
      this.#state = { format: 1, device, entries: {}, seen: {}, alias, joined: [], account: null, sent: [], got: {}, inbox: [] };
      this.#outText = { data: "", tabs: "", history: "" };
      this.#past = this.#pastOut = null;
      await IOUtils.remove(this.#path("vela-history.json"), { ignoreAbsent: true });
      await this.#save();
      await this.#write({ format: 1, device: { id: device, name: this.#name() }, on: false, at: Date.now() });
    } catch (error) { console.warn("Vela: sync could not be turned off cleanly", error); }
  }

  /** Something may have changed: look in a moment. */
  soon(delay = SETTLE) {
    if (!this.#listening || this.#timer) return;
    this.#timer = setTimeout(() => { this.#timer = 0; void this.run(); }, delay);
  }
  /** Tabs change all the time, so they wait longer. */
  tabsChanged() { if (this.#listening && this.kindOn("tabs")) this.soon(20000); }

  run() {
    if (this.#running) { this.#again = true; return this.#running; }
    if (!this.on || this.unavailable) return Promise.resolve();
    clearTimeout(this.#tick);
    this.#running = this.#pass()
      .catch(error => { console.error("Vela: sync stopped", error); this.#report = { ...this.#report, error: "Couldn’t sync. It will be tried again." }; })
      .finally(() => {
        this.#running = null;
        if (this.#listening) this.#tick = setTimeout(() => void this.#look(), TICK);
        this.#tell();
        if (this.#again) { this.#again = false; this.soon(1000); }
      });
    return this.#running;
  }
  /** The person asked: this device's changes go to ProairetOS, it syncs the account, and what came back is put here. */
  async now() {
    if (!this.on || this.unavailable) return;
    this.#pastAt = 0;
    await this.run();
    if ((await lazy.VelaBridge.about()).can.includes("sync-now")) await lazy.VelaHub.ask({ what: "sync" }, 60000);
    await this.run();
  }

  // ---------- Pages sent to one device ----------

  /** Sends a page to another device of this account; it shows there once both have synced. False when it cannot be sent. */
  async send(to, { url, title }) {
    const address = webAddress(url);
    if (!this.on || this.unavailable || !address || address.length > 2048 || !this.#report.devices.some(each => each.id === to)) return false;
    const state = await this.#load();
    const now = Date.now();
    state.sent = [{ id: Services.uuid.generateUUID().toString().slice(1, -1), to, url: address, title: words(title, 300), at: now }, ...state.sent.filter(each => now - each.at < WEEK)].slice(0, 30);
    await this.#save();
    await this.now();
    return true;
  }
  async dismiss(id) {
    const state = await this.#load();
    state.inbox = state.inbox.filter(each => each.id !== id);
    this.#report.inbox = state.inbox;
    await this.#save();
    this.#tell();
  }
  #receive(others, state, now) {
    const fresh = [];
    for (const device of others) for (const each of Array.isArray(device.tabs?.sent) ? device.tabs.sent.slice(0, 30) : []) {
      const url = webAddress(each?.url);
      if (each?.to !== state.device || !url || !GUID_DEVICE.test(each.id ?? "") || state.got[each.id] || !(now - each.at < WEEK)) continue;
      state.got[each.id] = now;
      fresh.push({ id: each.id, url, title: words(each.title, 300) || url, from: words(device.name, 80) || "Another device", at: Math.min(each.at, now) });
    }
    for (const [id, at] of Object.entries(state.got)) if (now - at > 2 * WEEK) delete state.got[id];
    state.inbox = [...fresh, ...state.inbox].filter(each => now - each.at < 30 * DAY).slice(0, 50);
    this.#report.inbox = state.inbox;
    if (Services.prefs.getBoolPref("vela.sync.notify", true)) for (const each of fresh.slice(0, 5)) this.#notify(each);
  }
  /** Through the system's own notifications. */
  #notify(each) {
    try {
      const options = { name: "vela-sent-" + each.id, imageURL: "chrome://branding/content/icon128.png", title: `From ${each.from}`, text: each.title, textClickable: true, cookie: each.id };
      let alert;
      if (typeof AlertNotification === "function") alert = new AlertNotification(options);
      else { alert = Cc["@mozilla.org/alert-notification;1"].createInstance(Ci.nsIAlertNotification); alert.init(options.name, options.imageURL, options.title, options.text, true, options.cookie); }
      Cc["@mozilla.org/alerts-service;1"].getService(Ci.nsIAlertsService).showAlert(alert, (_subject, topic) => {
        if (topic !== "alertclickcallback") return;
        const window = this.#windows()[0];
        if (!window) return;
        window.focus();
        this.openTabs(window, [each]);
        void this.dismiss(each.id);
      });
    } catch (error) { console.warn("Vela: a page that was sent here could not be told", error); }
  }

  // ---------- History, only when turned on ----------

  async #loadPast() {
    if (!this.#past) {
      const stored = await IOUtils.readJSON(this.#path("vela-history.json")).catch(() => null);
      this.#past = { given: stored?.given ?? {}, gone: stored?.gone ?? {}, cleared: stored?.cleared ?? 0 };
    }
    return this.#past;
  }
  #applyingPast = new Set();
  async #pastChanged(event) {
    if (!this.kindOn("history")) return;
    if (event.type === "page-visited") { this.soon(60000); return; }
    const past = await this.#loadPast();
    if (event.type === "history-cleared") Object.assign(past, { cleared: Date.now(), gone: {}, given: {} });
    else {
      // Pages Firefox forgets by age, or that sync itself took away, were not removed by the person here.
      if (event.reason !== PlacesVisitRemoved.REASON_DELETED || !event.isRemovedFromStore || this.#applyingPast.has(event.url)) return;
      past.gone[event.url] = Date.now();
    }
    this.#pastAt = 0;
    this.soon();
  }
  async #latestVisits() {
    const connection = await lazy.PlacesUtils.promiseDBConnection();
    // Without embedded pages, redirects (5, 6) and downloads (7).
    const rows = await connection.executeCached(`SELECT p.url, p.title, MAX(v.visit_date) AS at FROM moz_historyvisits v JOIN moz_places p ON p.id = v.place_id
      WHERE v.visit_date > :since AND p.hidden = 0 AND v.visit_type NOT IN (4, 5, 6, 7, 8) GROUP BY p.id ORDER BY at DESC LIMIT 6000`, { since: (Date.now() - HISTORY.days * DAY) * 1000 });
    return new Map(rows.map(row => [row.getResultByName("url"), { title: row.getResultByName("title") ?? "", at: Math.floor(row.getResultByName("at") / 1000) }]));
  }
  async #syncPast(others) {
    const past = await this.#loadPast();
    const now = Date.now(), since = Math.max(now - HISTORY.days * DAY, past.cleared);
    const here = await this.#latestVisits();
    const pages = new Map(), gone = new Map();
    for (const { history } of others) {
      if (!history || typeof history !== "object") continue;
      for (const each of Array.isArray(history.visits) ? history.visits.slice(0, HISTORY.most) : []) {
        const url = webAddress(each?.[0]), at = Math.min(Number(each?.[2]), now);
        if (!url || !(at > since) || at <= (past.gone[url] ?? 0) || at <= (here.get(url)?.at ?? 0) || at <= (pages.get(url)?.at ?? 0)) continue;
        pages.set(url, { at, title: words(each[1], 200) });
      }
      for (const [url, at] of Object.entries(history.gone ?? {}).slice(0, 1000)) if (Number(at) <= now) gone.set(url, Math.max(Number(at), gone.get(url) ?? 0));
    }
    for (const [url, at] of gone) {
      if (pages.get(url)?.at <= at) pages.delete(url);
      if (!here.has(url) || here.get(url).at > at) continue;
      this.#applyingPast.add(url);
      try { await lazy.PlacesUtils.history.remove(url); here.delete(url); } catch { /* It is not there any more. */ } finally { setTimeout(() => this.#applyingPast.delete(url), 1000); }
    }
    if (pages.size) {
      await lazy.PlacesUtils.history.insertMany([...pages].map(([url, { at, title }]) => ({ url, title: title || undefined, visits: [{ date: new Date(at), transition: lazy.PlacesUtils.history.TRANSITIONS.LINK }] })));
      for (const [url, { at }] of pages) past.given[url] = at;
    }
    for (const list of [past.gone, past.given]) for (const [url, at] of Object.entries(list)) if (now - at > HISTORY.days * DAY) delete list[url];
    if (!this.#pastOut || now - this.#pastAt >= HISTORY.every) {
      this.#pastAt = now;
      // What another device gave is that device's to pass on.
      this.#pastOut = { visits: [...here].filter(([url, each]) => each.at > since && each.at > (past.given[url] ?? 0) && webAddress(url) && url.length <= 1000 && !lazy.VelaBridge.supports(url))
        .slice(0, HISTORY.most).map(([url, each]) => [url, words(each.title, 200), each.at]), gone: { ...past.gone } };
    }
    await IOUtils.writeJSON(this.#path("vela-history.json"), past, { tmpPath: this.#path("vela-history.json.tmp") });
  }

  /** Every 15 seconds, one look at the time of ProairetOS's file; the work runs only when it changed. */
  async #look() {
    if (!this.#listening) return;
    let at = 0;
    try { at = (await IOUtils.stat(PathUtils.join(lazy.VelaBridge.folder, "in.json"))).lastModified; } catch { /* Not written yet. */ }
    if (at !== this.#inAt) { void this.run(); return; }
    this.#tick = setTimeout(() => void this.#look(), TICK);
  }

  #name() { try { return words(Services.dns.myHostName, 80) || "This device"; } catch { return "This device"; } }
  async #write(value) {
    const folder = lazy.VelaBridge.folder;
    // ProairetOS makes the folder; without it there is nobody to read the file.
    if (!folder || !(await IOUtils.exists(folder))) return false;
    const text = JSON.stringify(value);
    if (text.length > LIMIT) { this.#report.error = "There is too much to sync."; return false; }
    const path = PathUtils.join(folder, "out.json");
    await IOUtils.writeUTF8(path + ".tmp", text, { mode: "overwrite" });
    await IOUtils.setPermissions(path + ".tmp", 0o600);
    await IOUtils.move(path + ".tmp", path);
    return true;
  }

  async #pass() {
    const state = await this.#load();
    const folder = lazy.VelaBridge.folder;
    let incoming = null;
    try {
      this.#inAt = (await IOUtils.stat(PathUtils.join(folder, "in.json"))).lastModified;
      incoming = await lazy.VelaBridge.readShared("in.json", 32 * 1024 * 1024);
    } catch { this.#inAt = 0; }
    const answered = incoming?.format === 1 && Array.isArray(incoming.devices);
    const account = answered && /^[0-9a-f]{32}$/.test(incoming.account ?? "") ? incoming.account : null;
    // What was synced with one account is never put together with another's.
    const other = Boolean(account && state.account && state.account !== account);
    const ready = answered && incoming.state === "ready" && account !== null && !other;
    this.#report = { ...this.#report, state: other ? "other-account" : answered ? words(incoming.state, 40) : "waiting", error: null };
    // Without the account's answer nothing is compared, so a device never takes its own old copy for the account's.
    if (ready) {
      const others = incoming.devices.filter(each => each && each.id !== state.device && typeof each.id === "string");
      const now = Date.now();
      this.#touched.clear();
      const local = await this.#collect(state);
      const joined = new Set(state.joined);
      const noted = noteLocal({ entries: state.entries, seen: state.seen, now, local: local.values, kindOf, dates: local.dates, joined });
      const copies = others.map(each => this.#canonical(state, each.entries));
      const merged = mergeEntries([noted.entries, ...copies], now);
      // Two things alike are one saved twice, unless another device has them both.
      const apart = (first, second) => copies.some(copy => copy[first] && !copy[first].d && copy[second] && !copy[second].d);
      const wanted = new Map();
      for (const [key, entry] of merged) {
        const kind = kindOf(key);
        if (!kind || !this.kindOn(kind) || noted.held.has(kind)) continue;
        const here = local.values.get(kind)?.[key];
        if (entry.d ? here !== undefined : !same(here, entry.v)) wanted.set(key, entry);
      }
      let entries = {};
      for (const [key, entry] of merged) if (!(entry.d && now - entry.t > FORGET_AFTER)) entries[key] = entry;
      this.#applying = true;
      let kept = [];
      try { kept = await this.#apply(wanted, state, apart, local.values); }
      finally { setTimeout(() => { this.#applying = false; }, 0); }
      // Pairs found while applying go by one name from now on.
      entries = this.#canonical(state, entries);
      // What is here now is what the next look compares with; what could not be taken off goes back to the account.
      const after = await this.#collect(state);
      const seen = {};
      for (const [kind, values] of after.values) {
        if (noted.held.has(kind)) continue;
        Object.assign(seen, values);
        joined.add(kind);
      }
      this.#leaveForNext(seen, local.values, wanted, state);
      for (const [key, value] of Object.entries(state.seen)) if (noted.held.has(kindOf(key))) seen[key] = value;
      for (const key of kept) if (key in seen) entries[key] = { t: Math.max(now, (entries[key]?.t ?? 0) + 1), v: seen[key] };
      state.entries = entries;
      state.account = account;
      state.seen = seen;
      state.joined = [...joined].filter(kind => this.kindOn(kind));
      this.#receive(others, state, now);
      if (this.kindOn("history")) await this.#syncPast(others); else this.#pastOut = null;
      this.#report.held = [...noted.held];
      // What the account itself last did, where this ProairetOS says it: that is when the devices were in step.
      this.#report.lastRun = Number.isFinite(incoming.synced) ? incoming.synced : now;
      this.#report.trouble = ["offline", "limited", "failed"].includes(incoming.trouble) ? incoming.trouble : null;
      this.#report.devices = others.map(each => this.#device(each));
      await this.#save();
    }
    const data = ready ? JSON.stringify(state.entries) : "";
    const sent = state.sent.filter(each => Date.now() - each.at < WEEK);
    const tabs = ready && (this.kindOn("tabs") || sent.length) ? { ...(this.kindOn("tabs") ? this.#tabs() : { windows: [] }), ...(sent.length ? { sent } : {}) } : null;
    const history = ready ? this.#pastOut : null;
    const historyText = history ? JSON.stringify(history) : "";
    const tabsText = JSON.stringify(tabs);
    if (data !== this.#outText.data || tabsText !== this.#outText.tabs || historyText !== this.#outText.history || !(await IOUtils.exists(PathUtils.join(folder, "out.json")))) {
      if (tabsText !== this.#outText.tabs) this.#tabsAt = Date.now();
      const wrote = await this.#write({ format: 1, device: { id: state.device, name: this.#name() }, on: true, at: Date.now(), account: ready ? account : null, entries: ready ? state.entries : null, tabs, tabsAt: this.#tabsAt, history });
      if (wrote) this.#outText = { data, tabs: tabsText, history: historyText };
    }
  }

  /** What the person changed while the look was running is not something this look saw: the next one finds it as their
   *  change. Taken as seen, it would be put back to what the account had. */
  #leaveForNext(seen, local, wanted, state) {
    const wrapped = values => Object.fromEntries(Object.entries(values).map(([key, v]) => [key, { t: 1, v }]));
    const before = this.#canonical(state, wrapped(Object.assign({}, ...local.values())));
    const applied = new Set(Object.keys(this.#canonical(state, Object.fromEntries(wanted))));
    const names = this.#names(state);
    const later = new Set();
    for (const guid of this.#touched) for (const letter of "bo") later.add(`${letter}:${names.get(guid) ?? guid}`);
    // A workspace's place shifts when another comes or goes, so only its name and icon tell.
    const told = (key, v) => key[0] === "w" && v ? { n: v.n, i: v.i } : v;
    for (const key of new Set([...Object.keys(before), ...Object.keys(seen)])) {
      if ("spwnuc".includes(key[0]) && !same(told(key, before[key]?.v), told(key, seen[key])) && !(applied.has(key) && !this.#skipped.has(key))) later.add(key);
    }
    for (const key of later) {
      if (!(key in before) && !(key in seen)) continue;
      if (key in before) seen[key] = before[key].v; else delete seen[key];
      this.#again = true;
    }
  }
  #skipped = new Set();

  // ---------- What is here ----------

  async #collect(state) {
    const values = new Map();
    const dates = {};
    const names = this.#names(state);
    if (this.kindOn("bookmarks")) values.set("bookmarks", await this.#bookmarks(state, dates));
    if (this.kindOn("shortcuts")) {
      const pinned = this.#pinned();
      if (pinned) values.set("shortcuts", { "s:pinned": pinned });
    }
    if (this.kindOn("preferences")) {
      const settings = {};
      for (const [name, [type]] of Object.entries(SETTINGS)) {
        const value = this.#setting(name, type);
        if (value !== undefined) settings["p:" + name] = value;
      }
      values.set("preferences", settings);
    }
    if (this.kindOn("workspaces")) {
      const spaces = this.#spaces();
      if (spaces) values.set("workspaces", Object.fromEntries(spaces.map((space, index) => ["w:" + (names.get(space.uuid) ?? space.uuid),
        { n: words(space.name, 200), i: SPACE_ICON.test(space.icon ?? "") || (space.icon ?? "").length <= 8 ? space.icon ?? "" : "", o: index }])));
      if (spaces) {
        await lazy.VelaSpaces.ready();
        for (const space of spaces) {
          const kept = lazy.VelaSpaces.of(space.uuid);
          for (const [letter, part] of Object.entries(SPACE_PARTS)) if (kept[part].length) values.get("workspaces")[`${letter}:${names.get(space.uuid) ?? space.uuid}`] = kept[part];
        }
      }
    }
    return { values, dates };
  }

  /** Two devices may have saved the same thing before they synced: `alias` is the other names of what is here. Every
   *  device calls such a pair by the smaller of its names, so both settle on the same one. */
  #names(state) {
    const names = new Map();
    for (const [other, here] of Object.entries(state.alias)) {
      const known = names.get(here) ?? here;
      names.set(here, other < known ? other : known);
    }
    return names;
  }
  #here(state, id) { return state.alias[id] ?? id; }
  /** Entries with every name put into the one form. */
  #canonical(state, entries) {
    if (!entries || !Object.keys(state.alias).length) return entries ?? {};
    const names = this.#names(state);
    const name = id => names.get(this.#here(state, id)) ?? this.#here(state, id);
    const out = {};
    for (const [key, entry] of Object.entries(entries)) {
      const letter = key[0];
      if (!"bownuc".includes(letter) || !entry) { out[key] = entry; continue; }
      const next = letter + ":" + name(key.slice(2));
      let v = entry.v;
      if (letter === "b" && v?.p) v = { ...v, p: name(v.p) };
      if (letter === "o" && Array.isArray(v)) v = v.map(name);
      const each = entry.d ? entry : { ...entry, v };
      if (!out[next] || each.t > out[next].t) out[next] = each;
    }
    return out;
  }

  async #bookmarks(state, dates) {
    const { PlacesUtils } = lazy;
    const found = {};
    const names = this.#names(state);
    const name = guid => names.get(guid) ?? guid;
    const walk = (node, parent) => {
      const order = [];
      for (const child of node.children ?? []) {
        let value = null;
        const base = { p: name(parent), n: words(child.title ?? "", 1000), a: Math.floor((child.dateAdded ?? 0) / 1000) };
        if (child.type === PlacesUtils.TYPE_X_MOZ_PLACE_CONTAINER) value = { k: "f", ...base };
        else if (child.type === PlacesUtils.TYPE_X_MOZ_PLACE_SEPARATOR) value = { k: "s", ...base, n: "" };
        else if (child.type === PlacesUtils.TYPE_X_MOZ_PLACE && webAddress(child.uri)) {
          value = { k: "b", ...base, u: child.uri };
          if (child.tags) value.g = child.tags.split(",").sort();
        }
        if (!value) continue;
        const key = "b:" + name(child.guid);
        found[key] = value;
        dates[key] = Math.max(1, Math.floor((child.lastModified ?? 0) / 1000));
        order.push(name(child.guid));
        if (value.k === "f") walk(child, child.guid);
      }
      if (order.length > 1) found["o:" + name(node.guid)] = order;
    };
    for (const root of BOOKMARK_ROOTS) {
      const tree = await PlacesUtils.promiseBookmarksTree(root);
      if (tree) walk(tree, root);
    }
    return found;
  }

  #setting(name, type) {
    if (!Services.prefs.prefHasUserValue(name)) return undefined;
    return type === "bool" ? Services.prefs.getBoolPref(name) : Services.prefs.getStringPref(name);
  }
  #pinned() {
    try {
      const list = JSON.parse(Services.prefs.getStringPref(PINNED, "[]"));
      return Array.isArray(list) ? list.slice(0, 48).map(each => {
        const url = webAddress(each?.url);
        return url ? { url, label: words(each.label ?? each.title ?? "", 200) } : null;
      }) : null;
    } catch { return null; }
  }

  #windows() {
    return [...Services.wm.getEnumerator("navigator:browser")].filter(window => !window.closed && window.gBrowser
      && !lazy.PrivateBrowsingUtils.isWindowPrivate(window));
  }
  #manager() {
    for (const window of this.#windows()) {
      const manager = window.gZenWorkspaces;
      if (manager?.workspaceEnabled && !manager.privateWindowOrDisabled) return { window, manager };
    }
    return null;
  }
  #spaces() {
    const list = this.#manager()?.manager.getWorkspaces();
    return list?.length ? list : null;
  }

  /** This device's open pages, by window. Pages only: no private window, no browser page, no sign-in in an address. */
  #tabs() {
    const windows = [];
    let count = 0;
    for (const window of this.#windows()) {
      const spaces = new Map((window.gZenWorkspaces?.workspaceEnabled ? window.gZenWorkspaces.getWorkspaces() : []).map(space => [space.uuid, words(space.name, 200)]));
      const tabs = [];
      for (const tab of window.gBrowser.tabs) {
        const url = webAddress(tab.linkedBrowser?.currentURI?.spec);
        if (tab.closing || !url || url.length > 2048 || lazy.VelaBridge.supports(url) || (count += 1) > 300) continue;
        tabs.push({ url, title: words(tab.label, 300), pinned: tab.pinned || undefined, space: spaces.get(tab.getAttribute("zen-workspace-id")) });
      }
      if (tabs.length) windows.push({ tabs });
    }
    return { windows };
  }
  #device(each) {
    const windows = Array.isArray(each.tabs?.windows) ? each.tabs.windows.slice(0, 20) : [];
    return {
      id: each.id, name: words(each.name, 80) || "Another device", at: Number(each.tabsAt) || Number(each.at) || null,
      windows: windows.map(window => ({
        tabs: (Array.isArray(window?.tabs) ? window.tabs : []).slice(0, 300)
          .map(tab => ({ url: webAddress(tab?.url), title: words(tab?.title, 300), pinned: tab?.pinned === true, space: words(tab?.space, 200) }))
          .filter(tab => tab.url),
      })).filter(window => window.tabs.length),
    };
  }

  // ---------- What the account has ----------

  /** Makes this device match `wanted`. Gives back the keys whose removal was not carried out. */
  async #apply(wanted, state, apart, local) {
    this.#skipped.clear();
    // Changed by the person since it was read: theirs stays.
    const theirs = (key, here) => { const changed = !same(here, local.get(kindOf(key))?.[key]); if (changed) this.#skipped.add(key); return changed; };
    const kept = [];
    const of = letter => [...wanted].filter(([key]) => key[0] === letter);
    await this.#applyBookmarks(of("b"), of("o"), state, apart, kept);
    for (const [, entry] of of("s")) if (!entry.d && Array.isArray(entry.v) && !theirs("s:pinned", this.#pinned())) this.#applyPinned(entry.v);
    for (const [key, entry] of of("p")) if (SETTINGS[key.slice(2)] && !theirs(key, this.#setting(key.slice(2), SETTINGS[key.slice(2)][0]))) this.#applySetting(key.slice(2), entry);
    await this.#applySpaces(of("w"), state, apart, kept);
    const present = new Set(this.#spaces()?.map(space => space.uuid));
    for (const [letter, part] of Object.entries(SPACE_PARTS)) for (const [key, entry] of of(letter)) {
      const id = this.#here(state, key.slice(2));
      const mine = lazy.VelaSpaces.of(id)[part];
      if (present.has(id) && !theirs(key, mine.length ? mine : undefined)) await lazy.VelaSpaces.set(id, part, entry.d ? (part === "note" ? "" : []) : entry.v, "sync");
    }
    return kept;
  }

  async #applyBookmarks(items, orders, state, apart, kept) {
    const { bookmarks, tagging } = lazy.PlacesUtils;
    const source = bookmarks.SOURCES.SYNC;
    const roots = new Set(BOOKMARK_ROOTS);
    const valid = ([key, entry]) => GUID.test(key.slice(2)) && !roots.has(key.slice(2)) && (entry.d || (entry.v && ["b", "f", "s"].includes(entry.v.k)
      && GUID.test(entry.v.p) && (entry.v.k !== "b" || webAddress(entry.v.u))));
    const adds = new Map(items.filter(valid).filter(([, entry]) => !entry.d).map(([key, entry]) => [key.slice(2), entry.v]));
    const done = new Set();
    const place = async (guid, value, depth = 0) => {
      if (done.has(guid)) return;
      done.add(guid);
      if (adds.has(value.p) && depth < 40) await place(value.p, adds.get(value.p), depth + 1);
      let parent = roots.has(value.p) ? value.p : this.#here(state, value.p);
      const folder = await bookmarks.fetch(parent).catch(() => null);
      if (folder?.type !== bookmarks.TYPE_FOLDER) parent = bookmarks.unfiledGuid;
      let here = this.#here(state, guid);
      let known = await bookmarks.fetch(here).catch(() => null);
      if (!known) {
        // The same bookmark or folder, saved on both devices before they synced, is one thing and not two.
        const twin = await this.#twin(guid, value, parent, state, apart);
        if (twin) { state.alias[guid] = here = twin; known = await bookmarks.fetch(twin); }
      }
      if (this.#touched.has(here)) return;
      const title = value.k === "s" ? undefined : words(value.n, 1000);
      if (!known) {
        await bookmarks.insert({
          // Under the name it had here, if it was here before: the pairs in `alias` keep pointing at it.
          source, guid: here, parentGuid: parent, title, url: value.k === "b" ? value.u : undefined,
          type: value.k === "f" ? bookmarks.TYPE_FOLDER : value.k === "s" ? bookmarks.TYPE_SEPARATOR : bookmarks.TYPE_BOOKMARK,
          dateAdded: value.a > 0 && value.a < Date.now() ? new Date(value.a) : undefined,
        });
      } else if (value.k !== "s") {
        const change = { guid: here, source };
        if (known.title !== title) change.title = title;
        if (value.k === "b" && known.url?.href !== value.u) change.url = value.u;
        if (known.parentGuid !== parent) { change.parentGuid = parent; change.index = bookmarks.DEFAULT_INDEX; }
        if (Object.keys(change).length > 2) await bookmarks.update(change);
      }
      if (value.k === "b") {
        const uri = Services.io.newURI(value.u);
        const tags = Array.isArray(value.g) ? value.g.filter(tag => typeof tag === "string" && tag.length <= 100).slice(0, 50) : [];
        const now = tagging.getTagsForURI(uri);
        const add = tags.filter(tag => !now.includes(tag)), drop = now.filter(tag => !tags.includes(tag));
        if (add.length) tagging.tagURI(uri, add, source);
        if (drop.length && !(await this.#twinAddress(value.u, here))) tagging.untagURI(uri, drop, source);
      }
    };
    for (const [guid, value] of adds) await place(guid, value).catch(error => console.warn("Vela: a bookmark could not be kept in sync", error));
    // Bookmarks before the folders that held them, and a folder only once it is empty.
    const removed = items.filter(valid).filter(([, entry]) => entry.d).map(([key]) => key);
    const folders = [];
    for (const key of removed) {
      const guid = this.#here(state, key.slice(2));
      const known = await bookmarks.fetch(guid).catch(() => null);
      if (!known || this.#touched.has(guid)) continue;
      if (known.type === bookmarks.TYPE_FOLDER) { folders.push([key, guid]); continue; }
      await bookmarks.remove(guid, { source });
    }
    for (let round = 0; round < 40 && folders.length; round += 1) {
      let progress = false;
      for (const each of [...folders]) {
        const children = await lazy.PlacesUtils.promiseBookmarksTree(each[1]).catch(() => null);
        if (children?.children?.length) continue;
        await bookmarks.remove(each[1], { source }).catch(() => {});
        folders.splice(folders.indexOf(each), 1);
        progress = true;
      }
      if (!progress) break;
    }
    kept.push(...folders.map(([key]) => key));
    for (const [key, entry] of orders) {
      if (entry.d || !Array.isArray(entry.v)) continue;
      const parent = this.#here(state, key.slice(2));
      const order = entry.v.filter(guid => GUID.test(guid)).map(guid => this.#here(state, guid));
      const children = new Set((await lazy.PlacesUtils.promiseBookmarksTree(parent).catch(() => null))?.children?.map(child => child.guid));
      const present = order.filter(guid => children.has(guid));
      if (present.length > 1 && !this.#touched.has(parent)) await bookmarks.reorder(parent, present, { source }).catch(error => console.warn("Vela: a folder could not be put in order", error));
    }
  }
  async #twin(guid, value, parent, state, apart) {
    if (value.k === "s") return null;
    const { bookmarks } = lazy.PlacesUtils;
    const names = this.#names(state);
    const tree = await lazy.PlacesUtils.promiseBookmarksTree(parent).catch(() => null);
    for (const child of tree?.children ?? []) {
      if (child.guid === guid || apart("b:" + guid, "b:" + (names.get(child.guid) ?? child.guid))) continue;
      if ((child.title ?? "") !== words(value.n, 1000)) continue;
      if (value.k === "f" ? child.type === lazy.PlacesUtils.TYPE_X_MOZ_PLACE_CONTAINER : child.uri === value.u) {
        return (await bookmarks.fetch(child.guid)) ? child.guid : null;
      }
    }
    return null;
  }
  async #twinAddress(url, guid) {
    let other = false;
    await lazy.PlacesUtils.bookmarks.fetch({ url }, each => { if (each.guid !== guid) other = true; });
    return other;
  }

  #applyPinned(list) {
    const clean = list.slice(0, 48).map(each => {
      const url = webAddress(each?.url);
      return url ? { url, label: words(each.label, 200) } : null;
    });
    Services.prefs.setStringPref(PINNED, JSON.stringify(clean));
    lazy.NewTabUtils.pinnedLinks.resetCache();
    // The new tab page keeps its own copy of the list; ask it to read it again where it is running.
    try {
      const feed = lazy.AboutNewTab.activityStream?.store?.feeds?.get("feeds.topsites") ?? lazy.AboutNewTab.activityStream?.store?.feeds?.get("feeds.system.topsites");
      feed?.pinnedCache?.expire();
      void feed?.refresh?.({ broadcast: true });
    } catch { /* It reads the list when it next opens. */ }
  }

  #applySetting(name, entry) {
    const [type, check] = SETTINGS[name] ?? [];
    if (!type) return;
    if (entry.d) { Services.prefs.clearUserPref(name); return; }
    if (type === "bool" && typeof entry.v === "boolean") Services.prefs.setBoolPref(name, entry.v);
    else if (type === "string" && typeof entry.v === "string" && entry.v.length <= 2000 && (!check || check(entry.v))) Services.prefs.setStringPref(name, entry.v);
  }

  async #applySpaces(items, state, apart, kept) {
    if (!items.length) return;
    const found = this.#manager();
    if (!found) return;
    const { window, manager } = found;
    let list = manager.getWorkspaces().map(space => ({ ...space }));
    const places = new Map();
    const names = this.#names(state);
    for (const [key, entry] of items) {
      const id = key.slice(2);
      if (!UUID.test(id)) continue;
      const here = this.#here(state, id);
      const known = list.find(space => space.uuid === here);
      if (entry.d) {
        if (!known) continue;
        const used = window.gZenWorkspaces.allStoredTabs?.some(tab => tab.getAttribute("zen-workspace-id") === here && !tab.hasAttribute("zen-empty-tab"));
        if (used || list.length < 2 || manager.isWorkspaceActive(known)) kept.push(key);
        else list = list.filter(space => space !== known);
        continue;
      }
      const { n, i, o } = entry.v ?? {};
      const icon = SPACE_ICON.test(i ?? "") || (typeof i === "string" && i.length <= 8) ? i : "";
      if (typeof n !== "string" || !n.trim()) continue;
      if (known) { known.name = words(n, 200); if (icon) known.icon = icon; places.set(known.uuid, Number(o)); continue; }
      const twin = list.find(space => space.name === n && !apart(key, "w:" + (names.get(space.uuid) ?? space.uuid)));
      if (twin) { state.alias[id] = twin.uuid; if (icon) twin.icon = icon; places.set(twin.uuid, Number(o)); continue; }
      list.push({ uuid: here, name: words(n, 200), icon: icon || undefined, theme: { type: "gradient", gradientColors: [], opacity: 0.5, texture: 0 }, containerTabId: 0 });
      places.set(here, Number(o));
    }
    const at = space => places.has(space.uuid) && Number.isFinite(places.get(space.uuid)) ? places.get(space.uuid) : null;
    const order = list.map((space, index) => [space, at(space) ?? index, index]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(([space]) => space);
    window.gZenWindowSync.propagateWorkspacesToAllWindows(order);
    // The change shows once every window has drawn it.
    await new Promise(resolve => window.setTimeout(resolve, 150));
  }

  /** Opens another device's tabs here, unloaded until looked at, each in the workspace of the same name if there is one. */
  openTabs(window, tabs) {
    if (lazy.PrivateBrowsingUtils.isWindowPrivate(window)) return 0;
    const spaces = window.gZenWorkspaces?.workspaceEnabled ? window.gZenWorkspaces.getWorkspaces() : [];
    let opened = 0;
    for (const each of tabs.slice(0, 300)) {
      const url = webAddress(each.url);
      if (!url) continue;
      const tab = window.gBrowser.addTab(url, {
        createLazyBrowser: tabs.length > 1, title: each.title || url, inBackground: tabs.length > 1,
        triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({}),
      });
      const space = spaces.find(known => known.name === each.space);
      if (space && space.uuid !== window.gZenWorkspaces.activeWorkspace) window.gZenWorkspaces.moveTabToWorkspace(tab, space.uuid);
      if (tabs.length === 1) window.gBrowser.selectedTab = tab;
      opened += 1;
    }
    return opened;
  }
}
const GUID_DEVICE = /^[0-9a-f-]{36}$/;
const BOOKMARK_ROOTS = ["toolbar_____", "menu________", "unfiled_____", "mobile______"];
const PLACES_EVENTS = ["bookmark-added", "bookmark-removed", "bookmark-moved", "bookmark-title-changed", "bookmark-url-changed", "bookmark-tags-changed",
  "page-visited", "page-removed", "history-cleared"];

export const VelaSync = new Sync();
