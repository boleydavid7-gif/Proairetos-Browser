/* about:vela, registered once for the whole browser: the settings page, opened with the browser's own rights. */
const PAGE = "chrome://browser/content/vela/vela-page.html";
const CONTRACT = "@mozilla.org/network/protocol/about;1?what=vela";

class AboutVela {
  QueryInterface = ChromeUtils.generateQI(["nsIAboutModule"]);
  newChannel(uri, loadInfo) {
    const channel = Services.io.newChannelFromURIWithLoadInfo(Services.io.newURI(PAGE), loadInfo);
    channel.originalURI = uri;
    channel.owner = Services.scriptSecurityManager.getSystemPrincipal();
    return channel;
  }
  // Runs in the browser's own process and cannot be linked to or framed by a site.
  getURIFlags() { return Ci.nsIAboutModule.ALLOW_SCRIPT | Ci.nsIAboutModule.IS_SECURE_CHROME_UI; }
  getChromeURI() { return Services.io.newURI(PAGE); }
}

export const VelaPages = {
  register() {
    const registrar = Components.manager.QueryInterface(Ci.nsIComponentRegistrar);
    if (registrar.isContractIDRegistered(CONTRACT)) return;
    registrar.registerFactory(Components.ID("{6f2d9c5e-0b1f-4a57-9a53-7d1f0c2b8e41}"), "about:vela", CONTRACT, {
      createInstance: iid => new AboutVela().QueryInterface(iid),
    });
  },
};
