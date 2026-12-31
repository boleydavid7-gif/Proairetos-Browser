/* One site's own settings: zoom, sound, light or dark, sound that plays by itself, tracking protection and permissions.
 * Kept by the browser's own permission store, so clearing a site's settings clears these too; in a private window they
 * last until it closes. Sound and light or dark are Vela's (two permissions of its own), put on each page as it comes.
 */
const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  ContentBlockingAllowList: "moz-src:///toolkit/components/antitracking/ContentBlockingAllowList.sys.mjs",
  SitePermissions: "resource:///modules/SitePermissions.sys.mjs",
});
const MUTE = "vela-mute", SCHEME = "vela-scheme";
const SCHEMES = ["none", "light", "dark"];
/** The ones a page asks for, by the words the panel shows; the rest appear once a site has one. */
export const ASKED = { geo: "Location", camera: "Camera", microphone: "Microphone", "desktop-notification": "Notifications", popup: "Pop-ups", "persistent-storage": "Lasting storage", midi: "MIDI devices", "speaker-selection": "Speakers", "local-network": "Local network", "loopback-network": "Apps on this device" };
const ALWAYS = ["geo", "camera", "microphone", "desktop-notification"];
const { DENY_ACTION } = Ci.nsIPermissionManager;

/** The site in a tab as `{ uri, principal, host, reader }`, from the page itself or the one reader view shows, or null. */
export function siteOf(browser) {
  let uri = browser?.currentURI, reader = false;
  if (!uri) return null;
  if (uri.spec.startsWith("about:reader?")) {
    const address = new URLSearchParams(uri.spec.slice("about:reader?".length)).get("url");
    try { uri = Services.io.newURI(address); reader = true; } catch { return null; }
  }
  if (!uri.schemeIs("http") && !uri.schemeIs("https")) return null;
  const principal = Services.scriptSecurityManager.createContentPrincipal(uri, browser.contentPrincipal.originAttributes);
  return { uri, principal, host: uri.displayHost.replace(/^www\./, ""), reader };
}
const own = (principal, type) => Services.perms.testExactPermissionFromPrincipal(principal, type);
function keep(principal, type, value) {
  if (!value) { Services.perms.removeFromPrincipal(principal, type); return; }
  Services.perms.addFromPrincipal(principal, type, value, principal.privateBrowsingId ? Services.perms.EXPIRE_SESSION : Services.perms.EXPIRE_NEVER);
}

export const VelaSite = {
  /** Puts a page's sound and light or dark on it. */
  apply(browser) {
    const site = siteOf(browser);
    const context = browser.browsingContext;
    if (!context || context.isDiscarded) return;
    const scheme = SCHEMES[site ? own(site.principal, SCHEME) : 0] ?? "none";
    if (context.prefersColorSchemeOverride !== scheme) context.prefersColorSchemeOverride = scheme;
    const quiet = Boolean(site) && own(site.principal, MUTE) === DENY_ACTION;
    const tab = browser.ownerDocument.defaultView?.gBrowser?.getTabForBrowser(browser);
    if (!tab || quiet === tab.hasAttribute("vela-quiet")) return;
    // A tab the person silenced by itself stays as it is when it leaves the site.
    if (quiet !== browser.audioMuted) tab.toggleMuteAudio();
    tab.toggleAttribute("vela-quiet", quiet);
  },
  /** Every page of a window as it comes. Returns what stops it. */
  follow(window) {
    const { gBrowser } = window;
    const listener = {
      onStateChange: (browser, progress, request, flags) => {
        const { STATE_START, STATE_IS_DOCUMENT } = Ci.nsIWebProgressListener;
        if (progress.isTopLevel && flags & STATE_START && flags & STATE_IS_DOCUMENT) this.apply(browser);
      },
      onLocationChange: (browser, progress) => { if (progress.isTopLevel) this.apply(browser); },
    };
    gBrowser.addTabsProgressListener(listener);
    for (const browser of gBrowser.browsers) this.apply(browser);
    return () => gBrowser.removeTabsProgressListener(listener);
  },
  /** The other tabs of the same site take a change at once. */
  _everywhere() {
    for (const window of Services.wm.getEnumerator("navigator:browser")) for (const browser of window.gBrowser?.browsers ?? []) this.apply(browser);
  },

  /** What the panel shows, read now. */
  read(browser) {
    const site = siteOf(browser);
    if (!site) return null;
    const { principal } = site;
    const window = browser.ownerDocument.defaultView;
    const states = lazy.SitePermissions;
    const set = new Map(states.getAllForBrowser(browser).filter(each => each.id in ASKED).map(each => [each.id, each]));
    const permissions = Object.entries(ASKED).filter(([id]) => ALWAYS.includes(id) || set.has(id)).map(([id, label]) => {
      const { state, scope } = site.reader ? states.getForPrincipal(principal, id) : states.getForPrincipal(principal, id, browser);
      const value = state === states.ALLOW ? "allow" : state === states.BLOCK ? "block" : "ask";
      return { id, label, value, once: scope === states.SCOPE_TEMPORARY, fixed: scope === states.SCOPE_POLICY };
    });
    return {
      host: site.host, reader: site.reader,
      zoom: Math.round(window.ZoomManager.getZoomForBrowser(browser) * 100),
      quiet: own(principal, MUTE) === DENY_ACTION,
      scheme: SCHEMES[own(principal, SCHEME)] ?? "none",
      // Only a choice made for this site; otherwise the browser's own.
      autoplay: { [states.ALLOW]: "allow", [states.BLOCK]: "block", [states.AUTOPLAY_BLOCKED_ALL]: "block-all" }[own(principal, "autoplay-media")] ?? "default",
      protection: !site.reader && lazy.ContentBlockingAllowList.canHandle(browser) ? !lazy.ContentBlockingAllowList.includes(browser) : null,
      permissions,
    };
  },

  setQuiet(browser, quiet) { const site = siteOf(browser); if (site) { keep(site.principal, MUTE, quiet ? DENY_ACTION : 0); this._everywhere(); } },
  setScheme(browser, scheme) { const site = siteOf(browser); if (site) { keep(site.principal, SCHEME, Math.max(0, SCHEMES.indexOf(scheme))); this._everywhere(); } },
  setAutoplay(browser, value) {
    const states = lazy.SitePermissions;
    this._set(browser, "autoplay-media", { allow: states.ALLOW, block: states.BLOCK, "block-all": states.AUTOPLAY_BLOCKED_ALL }[value]);
  },
  setPermission(browser, id, value) {
    if (!(id in ASKED)) return;
    this._set(browser, id, { allow: lazy.SitePermissions.ALLOW, block: lazy.SitePermissions.BLOCK }[value]);
  },
  _set(browser, id, state) {
    const site = siteOf(browser), states = lazy.SitePermissions;
    if (!site) return;
    // An answer given for this visit only goes with it.
    states.removeFromPrincipal(site.principal, id, browser);
    // The browser drops a state that is its default; one chosen here is kept, so a later default doesn't change the site.
    if (state !== undefined) keep(site.principal, id, state);
  },
  /** Turns tracking protection on or off for the site and loads the page again, which is when it takes effect. */
  setProtection(browser, on) {
    if (!lazy.ContentBlockingAllowList.canHandle(browser)) return;
    if (on) lazy.ContentBlockingAllowList.remove(browser); else lazy.ContentBlockingAllowList.add(browser);
    browser.reload();
  },
};
