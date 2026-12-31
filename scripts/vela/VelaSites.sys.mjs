/* An installed website in a window of its own, for ProairetOS's dock, All apps and App Center: the page alone under the
 * desktop's title bar, with no tabs, toolbar or menus. It is Firefox's own window for one site (its "taskbar tab"), so
 * session restore, new tabs and links to elsewhere already leave it alone; its look is in vela-chrome.css
 * (:root[taskbartab]). Started by
 *   vela --vela-site <id> --vela-site-url <address> [--vela-site-name <name>]
 * which vela-overlay.py (sites) hooks into Firefox's handler for that window. Each site's window has an app id of its own,
 * vela-site-<id>, so the dock can tell it from Vela. A site that is already open comes forward.
 */
const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  TaskbarTabsWindowManager: "moz-src:///browser/components/taskbartabs/TaskbarTabsWindowManager.sys.mjs",
});
ChromeUtils.defineLazyGetter(lazy, "manager", () => new lazy.TaskbarTabsWindowManager());

const ID = /^[a-z0-9-]{1,64}$/;
/** The name ProairetOS gave each site, by its id. */
const names = new Map();
const opening = new Map();

export const siteAddress = spec => {
  if (typeof spec !== "string" || spec.length > 8192) return null;
  const url = URL.parse(spec);
  return url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url : null;
};
const siteWindow = id => [...Services.wm.getEnumerator("navigator:browser")]
  .find(win => !win.closed && win.document.documentElement.getAttribute("taskbartab") === id) ?? null;
/** The site a host belongs to (example.co.uk for mail.example.co.uk), or the host itself for an address or localhost. */
const base = host => { try { return Services.eTLD.getBaseDomainFromHost(host); } catch { return host; } };

export const VelaSites = {
  /** Takes the command line when it asks for a site; true when it did. */
  handle(line) {
    const id = line.handleFlagWithParam("vela-site", false);
    if (!id) return false;
    const url = siteAddress(line.handleFlagWithParam("vela-site-url", false));
    const name = (line.handleFlagWithParam("vela-site-name", false) ?? "").slice(0, 80);
    // Nothing else opens beside it, a bad address included.
    line.preventDefault = true;
    if (!url || !ID.test(id)) return true;
    // Vela may be starting only for this window.
    Services.startup.enterLastWindowClosingSurvivalArea();
    this.open({ id, url: url.href, name }).catch(console.error).finally(() => Services.startup.exitLastWindowClosingSurvivalArea());
    return true;
  },

  async open({ id, url, name = "" }) {
    if (name) names.set(id, name);
    const open = siteWindow(id);
    if (open) {
      if (open.windowState === open.STATE_MINIMIZED) open.restore();
      open.focus();
      return open;
    }
    // Two presses before the window is there open it once.
    if (!opening.has(id)) opening.set(id, lazy.manager.openWindow({ id, startUrl: url, userContextId: 0, shortcutRelativePath: `vela-site-${id}.desktop` }, null)
      .finally(() => opening.delete(id)));
    const win = await opening.get(id);
    for (const { linkedBrowser } of win.gBrowser.tabs) linkedBrowser.browsingContext.displayMode = "standalone";
    return win;
  },

  /** Called by vela-native.js in the site's own window once it has loaded. */
  dress(window) {
    const { document, gBrowser } = window;
    const root = document.documentElement;
    const id = root.getAttribute("taskbartab");
    const home = siteAddress(String(window.arguments?.[0] ?? ""));
    window.CustomTitlebar?.allowedBy("vela-site", false);
    // The title bar says what the page is called, with nothing after it.
    gBrowser.getWindowTitleForBrowser = browser => browser.contentTitle || names.get(id) || home?.hostname || "Vela";
    gBrowser.updateTitlebar();

    // There is no address field, so a page of another site (a sign-in, a link) says whose it is, with a way back.
    const html = tag => document.createElementNS("http://www.w3.org/1999/xhtml", tag);
    const bar = html("div");
    bar.id = "vela-site-bar";
    bar.hidden = true;
    const host = html("span"), back = html("button");
    back.type = "button";
    back.textContent = `Back to ${names.get(id) || home?.hostname || "the app"}`;
    back.addEventListener("click", () => {
      gBrowser.selectedBrowser.fixupAndLoadURIString(home.href, { triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({}) });
    });
    bar.append(host, back);
    document.getElementById("zen-appcontent-wrapper").prepend(bar);
    const look = uri => {
      const web = siteAddress(uri?.spec ?? "");
      const away = Boolean(home && web && (base(web.hostname) !== base(home.hostname) || (home.protocol === "https:" && web.protocol === "http:")));
      if (away) host.textContent = web.protocol === "http:" ? `Not secure · ${web.host}` : web.host;
      bar.hidden = !away;
    };
    const progress = { onLocationChange: (web, _request, uri) => { if (web.isTopLevel) look(uri); } };
    gBrowser.addProgressListener(progress);
    window.addEventListener("unload", () => gBrowser.removeProgressListener(progress), { once: true });
    look(gBrowser.currentURI);
    root.setAttribute("vela-ready", "true");
  },
};
