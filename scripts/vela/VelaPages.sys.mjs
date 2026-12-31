/* about:vela, registered once for the whole browser: welcome and saved text, opened with the browser's own rights. */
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
  // Firefox folds several categories into General in the older Settings layout.
  category(section) {
    const redesigned = Services.prefs.getBoolPref("browser.settings-redesign.enabled", false);
    const separate = name => redesigned || Services.prefs.getBoolPref(`browser.settings-redesign.${name}.enabled`, false);
    switch (section) {
      case "security": return "privacy";
      case "appearance": return redesigned ? "appearance" : "general";
      case "updates": return redesigned ? "about" : "general";
      case "downloads": return redesigned ? "downloads" : "general";
      case "translation": return separate("languages") ? "languages" : "general";
      case "tabs": case "keyboard": case "reading": return separate("tabsBrowsing") ? "tabsBrowsing" : "general";
      case "newtab": return "home";
      case "search": return "search";
      default: return "sync";
    }
  },
  preference(section) {
    return section && section !== "security" ? `${this.category(section)}-vela-${section}` : this.category(section);
  },

  register() {
    const registrar = Components.manager.QueryInterface(Ci.nsIComponentRegistrar);
    if (registrar.isContractIDRegistered(CONTRACT)) return;
    registrar.registerFactory(Components.ID("{6f2d9c5e-0b1f-4a57-9a53-7d1f0c2b8e41}"), "about:vela", CONTRACT, {
      createInstance: iid => new AboutVela().QueryInterface(iid),
    });
  },
};
