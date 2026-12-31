/* Tabs not looked at for a while are unloaded, and load again when opened: Firefox's own unloading, started by time.
 * A tab stays awake while anything of it could be lost or missed: see `mustStay` and VelaSleepChild.
 */
const ON = "vela.tabs.sleep", AFTER = "vela.tabs.sleep.minutes";
const EVERY = 5 * 60_000;
const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  clearInterval: "resource://gre/modules/Timer.sys.mjs", setInterval: "resource://gre/modules/Timer.sys.mjs", setTimeout: "resource://gre/modules/Timer.sys.mjs",
  PrivateBrowsingUtils: "resource://gre/modules/PrivateBrowsingUtils.sys.mjs", webrtcUI: "resource:///modules/webrtcUI.sys.mjs",
});

function mustStay(tab, window) {
  const browser = tab.linkedBrowser;
  if (!browser?.isConnected || !tab.linkedPanel || tab.closing) return true;
  const { scheme } = browser.currentURI ?? {};
  if (scheme !== "http" && scheme !== "https") return true;
  // In view (a split view shows more than the selected tab), pinned, loading, or asked by an extension to stay.
  if (tab.selected || browser.docShellIsActive || tab.pinned || tab.hasAttribute("zen-essential") || tab.hasAttribute("busy") || tab.undiscardable) return true;
  // Playing, in picture in picture, or using the camera, the microphone or a call.
  if (tab.soundPlaying || tab.pictureinpicture || lazy.webrtcUI.browserHasStreams(browser)) return true;
  if (browser.browsingContext?.currentWindowGlobal?.hasActivePeerConnections()) return true;
  if (browser.browsingContext?.watchedByDevTools || lazy.PrivateBrowsingUtils.isWindowPrivate(window)) return true;
  // A site allowed to send notifications sends them only while its page is loaded.
  return Services.perms.testExactPermissionFromPrincipal(browser.contentPrincipal, "desktop-notification") === Services.perms.ALLOW_ACTION;
}

/** Whether any frame of the page holds something typed and not sent. A page that does not answer is left as it is. */
async function unsaved(browser) {
  const frames = [];
  const walk = context => { if (context?.currentWindowGlobal) frames.push(context.currentWindowGlobal); for (const child of context?.children ?? []) walk(child); };
  walk(browser.browsingContext);
  const ask = async frame => {
    if (!/^https?$/.test(frame.documentURI?.scheme ?? "")) return false;
    return frame.getActor("VelaSleep").sendQuery("unsaved");
  };
  const late = new Promise(done => lazy.setTimeout(() => done([true]), 3000));
  try { return (await Promise.race([Promise.all(frames.map(ask)), late])).some(Boolean); } catch { return true; }
}

export const VelaSleep = {
  start() {
    if (this.started) return;
    this.started = true;
    // Safe in a web page's process: there is no parent side, so a page can only answer the one question, and only when asked.
    ChromeUtils.registerWindowActor("VelaSleep", {
      child: { esModuleURI: "chrome://browser/content/vela/VelaSleepChild.sys.mjs" },
      allFrames: true, remoteTypes: ["web"], safeForUntrustedWebProcess: true,
    });
    const follow = () => {
      lazy.clearInterval(this.timer);
      this.timer = Services.prefs.getBoolPref(ON, true) ? lazy.setInterval(() => void this.look(), EVERY) : null;
    };
    Services.prefs.addObserver(ON, follow);
    follow();
  },
  /** Puts to sleep every tab not looked at for longer than chosen; returns how many. */
  async look(now = Date.now()) {
    if (this.looking) return 0;
    this.looking = true;
    let slept = 0;
    try {
      const old = now - Math.max(5, Services.prefs.getIntPref(AFTER, 120)) * 60_000;
      for (const window of Services.wm.getEnumerator("navigator:browser")) {
        // Every space's tabs, not only the one in view.
        const { gBrowser, gZenWorkspaces } = window;
        for (const tab of [...(gZenWorkspaces?.allStoredTabs ?? gBrowser?.tabs ?? [])]) {
          if (tab.lastAccessed > old || mustStay(tab, window) || await unsaved(tab.linkedBrowser)) continue;
          await gBrowser.prepareDiscardBrowser(tab);
          // The person may have come back to it meanwhile.
          if (!window.closed && tab.lastAccessed <= old && !mustStay(tab, window) && gBrowser.discardBrowser(tab)) slept += 1;
        }
      }
    } finally { this.looking = false; }
    return slept;
  },
};
