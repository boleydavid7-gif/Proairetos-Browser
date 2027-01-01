/* Handing something from Vela to another program, only when the person asks for it: a file to the app the system opens its
 * kind with (whichever that is: the default apps are the person's, and none is forced), and, in a ProairetOS session,
 * words, files, invitations and websites to its own apps through the folder the two share (VelaHub.ask). A part this
 * ProairetOS does not answer is not offered. Nothing is ever handed over from a private window.
 */
const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  DownloadPaths: "resource://gre/modules/DownloadPaths.sys.mjs",
  Downloads: "resource://gre/modules/Downloads.sys.mjs",
  FileUtils: "resource://gre/modules/FileUtils.sys.mjs",
  VelaBridge: "chrome://browser/content/vela/VelaBridge.sys.mjs",
  VelaHub: "chrome://browser/content/vela/VelaHub.sys.mjs",
});
const mime = () => Cc["@mozilla.org/mime;1"].getService(Ci.nsIMIMEService);
const extensionOf = name => /\.([A-Za-z0-9]{1,10})$/.exec(name)?.[1].toLowerCase() ?? "";

export const REFUSED = {
  locked: "Your account is locked in ProairetOS. Open it there, then try again.",
  full: "There isn’t enough room on this device.",
  "too-large": "The file is too large.",
  missing: "The file is no longer there.",
  unavailable: "ProairetOS couldn’t do this. Try again.",
  "no-answer": "ProairetOS didn’t answer. Try again.",
};

/** What a page can be sent as: the app that keeps it, and what is said when the page holds none. */
export const SEND = {
  event: { label: "Calendar (event)", none: "No event was found on this page." },
  recipe: { label: "Soma (recipe)", none: "No recipe was found here." },
  expense: { label: "Oikonomia (expense)" },
  bill: { label: "Oikonomia (bill)" },
  booking: { label: "Poreia (booking)" },
  item: { label: "Ktema (belonging)" },
};

export const VelaHandoff = {
  /** The app the system opens this kind with: `{ name, open(path) }`, or null when it has none or it is Vela. */
  defaultApp({ type = "", name = "" }) {
    try {
      const info = mime().getFromTypeAndExtension(type, extensionOf(name));
      const app = info.hasDefaultHandler ? info.defaultDescription : "";
      if (!app || /^(vela|zen|firefox)\b/i.test(app)) return null;
      return {
        name: app,
        open(path) {
          info.preferredAction = Ci.nsIHandlerInfo.useSystemDefault;
          info.alwaysAskBeforeHandling = false;
          info.launchWithFile(new lazy.FileUtils.File(path));
        },
      };
    } catch { return null; }
  },

  /** Opens a copy of a page's picture or PDF in the system's app for it. The copy is read only and goes when Vela closes. */
  async openCopy(app, { url, type = "", name = "", browser, referrerInfo }) {
    let leaf = name || decodeURIComponent(URL.parse(url)?.pathname.split("/").pop() || "") || "file";
    if (!extensionOf(leaf)) try { leaf += "." + mime().getPrimaryExtension(type, ""); } catch { /* It opens by its contents. */ }
    leaf = lazy.DownloadPaths.sanitize(leaf) || "file";
    const folder = await IOUtils.createUniqueDirectory(PathUtils.tempDir, "vela-open", 0o700);
    const path = PathUtils.join(folder, leaf);
    const download = await lazy.Downloads.createDownload({
      source: { url, referrerInfo, userContextId: browser?.browsingContext?.originAttributes.userContextId ?? 0, cookieJarSettings: browser?.cookieJarSettings, isPrivate: false },
      target: path,
    });
    await download.start();
    await IOUtils.setPermissions(path, 0o400);
    Cc["@mozilla.org/uriloader/external-helper-app-service;1"].getService(Ci.nsPIExternalAppLauncher).deleteTemporaryFileOnExit(new lazy.FileUtils.File(path));
    app.open(path);
  },

  /** What this ProairetOS takes from Vela, by its own words for it; empty outside its session. */
  async abilities() { return lazy.VelaBridge.app ? (await lazy.VelaBridge.about()).can : []; },

  /** What a page can be sent as now: ProairetOS names only the apps the person has added there. */
  async targets() {
    if (!lazy.VelaBridge.app || !Services.prefs.getBoolPref("vela.proairetos.send", true)) return [];
    const { can, send } = await lazy.VelaBridge.about();
    return can.includes("send") ? Object.keys(SEND).filter(each => send.includes(each)) : [];
  },
  /** Sends the page in `browser`, or only `words` selected on it, to the app that keeps `to`. It opens its form there. */
  async send(to, browser, words = "") {
    // One document from here on: its address, title and words belong together though the tab may go on to another page.
    const shown = browser?.browsingContext?.currentWindowGlobal, url = URL.parse(shown?.documentURI?.spec ?? "");
    if (!SEND[to] || !["http:", "https:"].includes(url?.protocol) || shown.documentPrincipal.privateBrowsingId) return REFUSED.unavailable;
    const title = shown.documentTitle || url.host;
    url.username = url.password = "";
    const page = await shown.getActor("VelaArticle").sendQuery("page").catch(() => null);
    if (!page) return "Couldn’t read this page. Try again.";
    const { text, data, site } = page;
    if (url.href.length > 2048) url.search = url.hash = "";
    const result = await lazy.VelaHub.ask({ what: "send", to, url: url.href, title, site, text: words || text, data: words ? [] : data, selected: Boolean(words) }, 15000);
    return result === "nothing" ? SEND[to].none ?? REFUSED.unavailable : result === null ? null : REFUSED[result] ?? REFUSED.unavailable;
  },

  /** Sends the address of a link, not opened here, to the app that reads it for itself: a recipe, for Soma's import. */
  async sendLink(to, browser, address, title = "") {
    const url = URL.parse(address);
    if (to !== "recipe" || !["http:", "https:"].includes(url?.protocol) || !browser || browser.browsingContext?.originAttributes.privateBrowsingId) return REFUSED.unavailable;
    url.username = url.password = "";
    if (url.href.length > 2048) return "This link is too long to send.";
    const result = await lazy.VelaHub.ask({ what: "send", to, url: url.href, title, link: true }, 15000);
    return result === null ? null : REFUSED[result] ?? REFUSED.unavailable;
  },

  /** Each answers null once it is done, else why not, in words. */
  async note(name, text) { return REFUSED[await lazy.VelaHub.ask({ what: "note", name, text }, 10000)] ?? null; },
  async toFiles(path) { return REFUSED[await lazy.VelaHub.ask({ what: "file", path }, 180000)] ?? null; },
  async toCalendar(path) { return REFUSED[await lazy.VelaHub.ask({ what: "event", path }, 10000)] ?? null; },
  async website(name, url, { badge = "", pinned = true } = {}) {
    // Match velaBridge.cjs. It discards invalid requests without an answer.
    const page = URL.parse(url);
    if (page?.protocol !== "https:" || page.username || page.password) return "Only secure websites without embedded credentials can be installed.";
    if (page.href.length > 2048) return "This address is too long to install. Try the site’s home page.";
    const result = await lazy.VelaHub.ask({ what: "website", name, url: page.href, badge, pinned }, 25000);
    return result === null ? null : REFUSED[result] ?? REFUSED.unavailable;
  },
};
