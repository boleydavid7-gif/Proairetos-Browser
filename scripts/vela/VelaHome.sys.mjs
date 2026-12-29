/* What Vela adds to the new tab page (Firefox's own page, styled by vela-home.css), both off until chosen:
 *   vela.home.continue    Continue browsing: tabs closed lately on this device, and the last session
 *   vela.home.wallpaper   the wallpaper ProairetOS shows now
 * The page runs in a process of its own and can read neither, so this side hands it only what it draws
 * (VelaHomeChild.sys.mjs). A private window's page gets nothing about tabs, and its tabs are never listed.
 */
const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  PlacesUtils: "resource://gre/modules/PlacesUtils.sys.mjs",
  PrivateBrowsingUtils: "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
  SessionStore: "moz-src:///browser/components/sessionstore/SessionStore.sys.mjs",
  VelaBridge: "chrome://browser/content/vela/VelaBridge.sys.mjs",
  clearInterval: "resource://gre/modules/Timer.sys.mjs",
  setInterval: "resource://gre/modules/Timer.sys.mjs",
});
const CONTINUE = "vela.home.continue";
const WALLPAPER = "vela.home.wallpaper";
const CLOSED = "sessionstore-closed-objects-changed";
/** The page's colors decide the wallpaper's veil, so they are followed too. */
const WATCHED = ["vela.home.", "vela.theme."];
const MOST = 6;
const LOOK = 10000;
const on = name => Services.prefs.getBoolPref(name, false);

const pages = new Set();
let timer = 0;
/** The picture as it was last read: `{ at, bytes }`. */
let picture = null;

async function lookAtWallpaper() {
  const next = on(WALLPAPER) ? await lazy.VelaBridge.wallpaper(picture?.at) : null;
  if (next && !next.bytes) return;
  if (!next && !picture) return;
  picture = next;
  for (const page of pages) void page.send();
}
const watcher = {
  observe(_subject, topic, name) {
    if (topic === "nsPref:changed" && name === WALLPAPER) {
      void lazy.VelaBridge.wantWallpaper(on(WALLPAPER));
      watch();
      void lookAtWallpaper();
      return;
    }
    // Recently closed tabs change only what a page that shows them draws.
    if (topic === CLOSED && !on(CONTINUE)) return;
    for (const page of pages) void page.send();
  },
};
/** Looks for a new wallpaper only while a new tab page is open and shows it. */
function watch() {
  const wanted = pages.size > 0 && on(WALLPAPER) && Boolean(lazy.VelaBridge.folder);
  if (wanted === Boolean(timer)) return;
  if (wanted) { timer = lazy.setInterval(lookAtWallpaper, LOOK); void lookAtWallpaper(); }
  else { lazy.clearInterval(timer); timer = 0; }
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
async function closedTabs() {
  const tabs = lazy.SessionStore.getClosedTabData({ private: false, closedTabsFromAllWindows: true }).sort((a, b) => b.closedAt - a.closedAt);
  const found = new Map();
  for (const tab of tabs) {
    const page = lastPage(tab);
    if (page && !found.has(page.url.href)) found.set(page.url.href, { id: tab.closedId, title: page.title.slice(0, 200), host: page.url.host.replace(/^www\./, ""), href: page.url.href });
    if (found.size === MOST) break;
  }
  return Promise.all([...found.values()].map(async ({ href, ...tab }) => ({ ...tab, icon: await iconOf(href) })));
}

export class VelaHomeParent extends JSWindowActorParent {
  /** The picture this page already has. */
  #given = 0;

  get #window() { return this.browsingContext?.top.embedderElement?.ownerDocument.defaultView ?? null; }
  get #private() { return !this.#window || lazy.PrivateBrowsingUtils.isWindowPrivate(this.#window); }

  actorCreated() {
    if (!pages.size) {
      for (const name of WATCHED) Services.prefs.addObserver(name, watcher);
      Services.obs.addObserver(watcher, CLOSED);
    }
    pages.add(this);
    watch();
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
    const resume = tabs ? { tabs: await closedTabs(), session: lazy.SessionStore.canRestoreLastSession } : null;
    const wallpaper = !on(WALLPAPER) || !picture ? null : picture.at === this.#given ? { at: picture.at } : picture;
    this.#given = wallpaper?.at ?? 0;
    return { resume, wallpaper };
  }
  async send() {
    try { this.sendAsyncMessage("VelaHome:Show", await this.#what()); } catch { /* The page closed meanwhile. */ }
  }
  receiveMessage({ name, data }) {
    if (name === "VelaHome:Read") return this.#what();
    const window = this.#window;
    if (!window || this.#private || !on(CONTINUE)) return null;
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
  /** Whether this ProairetOS hands over its wallpaper. */
  async hasWallpaper() { return (await lazy.VelaBridge.about()).can.includes("wallpaper"); },
};
