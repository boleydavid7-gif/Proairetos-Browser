/* Vela's side of ProairetOS: which pages it can open, starting it, and knowing whether it did.
 *
 * Everything here is for the ProairetOS session on this device. The two programs share one private folder in the
 * person's runtime folder (in memory, 0700, gone when they sign out):
 *   app.json        written by ProairetOS: what this version of it can do, and Vela's last verified update check
 *   open-<token>    written by ProairetOS once it has taken the page a launch asked for
 *   out.json        written by Vela, in.json by ProairetOS: sync (VelaSync.sys.mjs)
 *   capture-<token>.json   written by Vela, answered with captured-<token>.json; want-today, answered with today.json
 *                   (VelaHub.sys.mjs)
 *   ask-<token>.json   written by Vela when the person hands something over, answered with asked-<token>.json
 *   want-wallpaper  written by Vela while its new tab page shows the wallpaper, answered with wallpaper.jpg
 * packages/desktop-app/velaBridge.cjs in Proairetos is the other side, and siteLink.cjs checks every address again.
 */
import { setTimeout } from "resource://gre/modules/Timer.sys.mjs";

export const PROAIRETOS_ORIGIN = "https://proairetos.com";
const PROAIRETOS_APP = "/opt/Proairetos/proairetos";
/** Graphe's own site; its front page is the Graphe window (GRAPHE in siteLink.cjs). */
const GRAPHE_SITE = "writer.proairetos.com";
const PROAIRETOS_SITES = new Set(["proairetos.com", "www.proairetos.com"]);
/** Proairetos's own places (ROUTES in Proairetos's siteLink.cjs) and its add-ons' paths (the generated catalog). */
const PLACES = new Set([
  "today", "reflect", "practices", "capture", "compass", "plan", "journal", "insights", "schedule", "review", "settings",
  "calendar", "meditate", "connections", "browser", "files", "photos", "reader", "calculator", "clock", "media",
  "workspace", "studio",
]);
const APPS = new Set([
  "askesis", "hydros", "soma", "oikonomia", "poreia", "theoria", "praxis", "diaita", "philia", "ergon", "therapeia",
  "dynamis", "ktema", "phyton", "mneme", "melete",
]);
/** The longest address passed to ProairetOS: older versions read 8,192 characters with 4,096 of them after the #. */
const LIMIT = { url: 8192, search: 400, hash: 4096 };
const LONG_LIMIT = { url: 40000, search: 400, hash: 32768 };
const ANSWER_MS = 6000;
const PROCESS_MS = 12000;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function token() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

export const VelaBridge = {
  /** Whether this is a ProairetOS session with the app installed. Read each time: the app can be installed meanwhile. */
  get app() {
    if (!(Services.env.get("XDG_CURRENT_DESKTOP") || "").split(":").includes("Proairetos")) return null;
    try {
      const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
      file.initWithPath(PROAIRETOS_APP);
      return file.exists() && file.isExecutable() ? file : null;
    } catch {
      return null;
    }
  },

  /** The folder shared with ProairetOS, or null outside its session. */
  get folder() {
    const runtime = Services.env.get("XDG_RUNTIME_DIR");
    if (!runtime || !runtime.startsWith("/") || !this.app) return null;
    return PathUtils.join(runtime, "proairetos-vela");
  },

  /** A small JSON file from the shared folder, or null. Links and oversized files are refused. */
  async readShared(name, limit = 65536) {
    if (!this.folder) return null;
    const path = PathUtils.join(this.folder, name);
    try {
      const file = await IOUtils.getFile(path);
      if (file.isSymlink()) return null;
      const info = await IOUtils.stat(path);
      if (info.type !== "regular" || info.size > limit) return null;
      const value = JSON.parse(await IOUtils.readUTF8(path));
      return value && typeof value === "object" ? value : null;
    } catch {
      return null;
    }
  },

  /** Puts a small JSON file into the shared folder, whole or not at all. False when ProairetOS has not made the folder. */
  async writeShared(name, value) {
    if (!this.folder) return false;
    const path = PathUtils.join(this.folder, name);
    try {
      if (!(await IOUtils.exists(this.folder))) return false;
      await IOUtils.writeUTF8(path + ".tmp", JSON.stringify(value), { mode: "overwrite" });
      await IOUtils.setPermissions(path + ".tmp", 0o600);
      await IOUtils.move(path + ".tmp", path);
      return true;
    } catch (error) {
      console.warn("Vela: could not write for ProairetOS", error);
      return false;
    }
  },
  async removeShared(name) {
    if (this.folder) await IOUtils.remove(PathUtils.join(this.folder, name), { ignoreAbsent: true }).catch(() => {});
  },
  /** When a file in the shared folder last changed, 0 when it is not there. */
  async changedAt(name) {
    if (!this.folder) return 0;
    try { return (await IOUtils.stat(PathUtils.join(this.folder, name))).lastModified; } catch { return 0; }
  },

  /** Asks ProairetOS for the wallpaper in use, or stops asking. */
  wantWallpaper(wanted) { return this.want("want-wallpaper", wanted); },
  /** Asks for something for as long as its file is there. */
  async want(name, wanted) {
    if (!this.folder) return;
    const path = PathUtils.join(this.folder, name);
    try {
      if (wanted) await IOUtils.write(path, new Uint8Array(), { mode: "create", permissions: 0o600 }); else await IOUtils.remove(path, { ignoreAbsent: true });
    } catch { /* Asked for already, or ProairetOS has not made the folder yet. */ }
  },
  /** The wallpaper ProairetOS last left here: `{ at, bytes }`, `{ at }` when it is the one from `since`, or null. */
  async wallpaper(since = 0) {
    if (!this.folder) return null;
    const path = PathUtils.join(this.folder, "wallpaper.jpg");
    try {
      if ((await IOUtils.getFile(path)).isSymlink()) return null;
      const info = await IOUtils.stat(path);
      if (info.type !== "regular" || info.size > 8 * 1024 * 1024) return null;
      if (info.lastModified === since) return { at: since };
      const bytes = await IOUtils.read(path);
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? { at: info.lastModified, bytes } : null;
    } catch {
      return null;
    }
  },

  /** What the running ProairetOS says about itself: `{ can: [...], vela, send: [...] }`. Nothing from an older version. */
  async about() {
    const value = await this.readShared("app.json");
    if (value?.format !== 1 || !Array.isArray(value.can)) return { can: [], vela: null, send: [] };
    return { can: value.can.filter(each => typeof each === "string"), vela: value.vela ?? null, send: Array.isArray(value.send) ? value.send.filter(each => typeof each === "string") : [] };
  },

  /** Whether ProairetOS has a window or a place for this address. The same rules as its siteLink.cjs. */
  supports(spec, limit = LONG_LIMIT) {
    if (typeof spec !== "string" || spec.length > limit.url || /[\u0000-\u001f\u007f\s]/.test(spec)) return false;
    const url = URL.parse(spec);
    if (url?.protocol === "https:" && url.hostname === GRAPHE_SITE) return url.pathname === "/" && !url.port && !url.username && !url.password && !url.search && !url.hash;
    if (!url || url.protocol !== "https:" || !PROAIRETOS_SITES.has(url.hostname)) return false;
    if (url.port || url.username || url.password || url.search.length > limit.search || url.hash.length > limit.hash) return false;
    const parts = url.pathname.split("/").filter(Boolean);
    if (!parts.length) return true;
    const first = parts[0].toLowerCase();
    return APPS.has(first) || (parts.length === 1 && PLACES.has(first));
  },

  _opening: new Map(),

  /**
   * Opens an address in ProairetOS. True only once it has taken the page: the program ended well, and, where this
   * version of ProairetOS answers, its answer arrived. The same address asked for again while it opens is one launch,
   * so a double click never makes two windows.
   */
  open(spec) {
    const running = this._opening.get(spec);
    if (running) return running;
    const opening = this._open(spec)
      .catch(error => { console.warn("Vela: could not open the page in ProairetOS", error); return false; });
    this._opening.set(spec, opening);
    // Held a moment past the answer: a page that asks again at once is the same request.
    opening.then(() => setTimeout(() => this._opening.delete(spec), 1500));
    return opening;
  },

  async _open(spec) {
    const app = this.app;
    if (!app) return false;
    const { can } = await this.about();
    if (!this.supports(spec, can.includes("long") ? LONG_LIMIT : LIMIT)) return false;
    const answers = can.includes("answer");
    const id = token();
    const args = ["--proairetos-session", "--proairetos-open-url=" + spec];
    if (answers) args.push("--proairetos-open-token=" + id);
    const ended = await this._run(app, args);
    if (ended === false) return false;
    if (!answers) return true;
    const answer = PathUtils.join(this.folder, "open-" + id);
    for (let waited = 0; waited < ANSWER_MS; waited += 100) {
      if (await IOUtils.exists(answer).catch(() => false)) {
        await IOUtils.remove(answer, { ignoreAbsent: true }).catch(() => {});
        return true;
      }
      await wait(100);
    }
    return false;
  },

  /** Runs the program: true when it ended well, false when it could not start or ended with an error, null while it runs on. */
  _run(app, args) {
    return new Promise(resolve => {
      const process = Cc["@mozilla.org/process/util;1"].createInstance(Ci.nsIProcess);
      process.init(app);
      process.startHidden = true;
      const observer = {
        observe(_subject, topic) {
          resolve(topic === "process-finished" && process.exitValue === 0);
        },
      };
      try { process.runwAsync(args, args.length, observer); } catch { resolve(false); return; }
      setTimeout(() => resolve(null), PROCESS_MS);
    });
  },

  // ---------- Pages handed over ----------

  /** Tabs whose Proairetos pages stay in Vela: the person asked for it, or ProairetOS did not open one. */
  _here: new WeakSet(),
  keepHere(browser) { this._here.add(browser); },

  /**
   * Vela keeps its own browser storage, so proairetos.com in a tab knows neither the account nor the apps added (an
   * add-on showed "Add" though it was added). In the ProairetOS session such a page is handed to the app before
   * anything is sent: an add-on opens in its own window, Today, Settings and the other places on the desktop. A link never
   * turns into the site by itself: when the app does not open it, a line says so and offers the page in Vela. With
   * vela.proairetos.openInApp false, and in private windows, the page loads in Vela. One observer for the whole browser,
   * registered by its first window.
   */
  watchPages() {
    if (this._watching) return;
    this._watching = true;
    Services.obs.addObserver(this, "http-on-modify-request");
  },
  observe(subject, topic) {
    if (topic !== "http-on-modify-request") return;
    const channel = subject.QueryInterface(Ci.nsIHttpChannel);
    const { loadInfo } = channel;
    if (loadInfo?.externalContentPolicyType !== Ci.nsIContentPolicy.TYPE_DOCUMENT || !loadInfo.isTopLevelLoad) return;
    if ((!PROAIRETOS_SITES.has(channel.URI.asciiHost) && channel.URI.asciiHost !== GRAPHE_SITE) || !this.supports(channel.URI.spec)) return;
    if (!Services.prefs.getBoolPref("vela.proairetos.openInApp", true) || channel.requestMethod !== "GET") return;
    // Never from a private window.
    if (loadInfo.originAttributes.privateBrowsingId) return;
    // Reloading, going back and a session coming back show what the tab already had.
    if (channel.loadFlags & (Ci.nsIRequest.VALIDATE_ALWAYS | Ci.nsIRequest.VALIDATE_NEVER | Ci.nsIRequest.LOAD_FROM_CACHE)) return;
    const browser = loadInfo.targetBrowsingContext?.top.embedderElement;
    const tab = browser?.documentGlobal?.gBrowser?.getTabForBrowser(browser) ?? browser?.ownerDocument?.defaultView?.gBrowser?.getTabForBrowser(browser);
    if (!tab || this._here.has(browser) || !this.app) return;
    // The person's own click or address, or a link from another program (a message, a document), goes as it is. A page that
    // moves on by itself may bring its app forward only from the tab in view, and hands it no words of its own.
    const own = loadInfo.triggeringPrincipal.isSystemPrincipal || loadInfo.hasValidUserGestureActivation || loadInfo.loadTriggeredFromExternal;
    if (!own && !tab.selected) return;
    channel.cancel(Cr.NS_BINDING_ABORTED);
    void this._handOver(browser, tab, own ? channel.URI.spec : channel.URI.specIgnoringRef, loadInfo.triggeringPrincipal);
  },
  async _handOver(browser, tab, spec, triggeringPrincipal) {
    const opened = await this.open(spec);
    const window = tab.ownerDocument?.defaultView;
    if (!window || window.closed || tab.closing || !tab.isConnected) return;
    if (!opened) window.velaNotOpened?.(spec, triggeringPrincipal);
    // A tab opened only for this page has nothing to show: take it away, as long as others are left.
    const { gBrowser } = window;
    const shown = browser.currentURI?.spec ?? "";
    if (!browser.canGoBack && gBrowser.tabs.length > 1 && (["", "about:blank"].includes(shown) || shown.replace(/^http:/, "https:").startsWith(spec))) gBrowser.removeTab(tab);
    else browser.userTypedValue = null;
  },

  /** Text for the # part of an address, cut to what fits, with an ellipsis where it was cut. */
  _fit(text, room) {
    const clean = text.replace(/\u0000/g, "").trim();
    if (encodeURIComponent(clean).length <= room) return clean;
    const letters = Array.from(clean);
    let low = 0, high = letters.length;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (encodeURIComponent(letters.slice(0, middle).join("")).length <= room - 9) low = middle; else high = middle - 1;
    }
    return letters.slice(0, low).join("").trimEnd() + "…";
  },

  /** Proairetos's Capture with these words in it. They stay in the # part, which no server receives. */
  captureAddress(text) {
    const url = new URL("/", PROAIRETOS_ORIGIN);
    url.hash = "capture=" + encodeURIComponent(this._fit(text, 24000));
    return url.href;
  },

  /** Mneme's new note with this title, address and words. `room` keeps older versions within what they read. */
  noteAddress({ title = "", url: page = "", text = "" }, room = 24000) {
    const url = new URL("/mneme/", PROAIRETOS_ORIGIN);
    const parts = { "vela-page": "1", title: title.trim().slice(0, 512), url: page };
    if (text) parts.text = this._fit(text, room);
    url.hash = Object.entries(parts).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("&");
    return url.href;
  },
};
