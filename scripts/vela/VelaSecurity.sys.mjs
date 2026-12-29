/* What Vela's security and privacy page shows, read from Firefox itself each time it is asked. Nothing here is
 * estimated: a part that cannot be read is null, and the page says it could not be read. */
import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  AddonManager: "resource://gre/modules/AddonManager.sys.mjs",
  PrivateBrowsingUtils: "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
  SiteDataManager: "resource:///modules/SiteDataManager.sys.mjs",
  SitePermissions: "resource:///modules/SitePermissions.sys.mjs",
});

const DAY = 86400000;
const pref = {
  bool: (name, fallback) => Services.prefs.getBoolPref(name, fallback),
  int: (name, fallback) => Services.prefs.getIntPref(name, fallback),
  string: (name, fallback) => Services.prefs.getStringPref(name, fallback),
};
const attempt = async read => { try { return await read(); } catch (error) { console.warn("Vela: a security reading is unavailable", error); return null; } };

export const VelaSecurity = {
  /** Firefox's own record of what tracking protection blocked, by day and kind (about:protections reads the same one). */
  protection(days = 7) {
    return attempt(async () => {
      const service = Cc["@mozilla.org/tracking-db-service;1"].getService(Ci.nsITrackingDBService);
      const names = {
        [Ci.nsITrackingDBService.TRACKERS_ID]: "trackers",
        [Ci.nsITrackingDBService.TRACKING_COOKIES_ID]: "cookies",
        [Ci.nsITrackingDBService.SOCIAL_ID]: "social",
        [Ci.nsITrackingDBService.FINGERPRINTERS_ID]: "fingerprinters",
        [Ci.nsITrackingDBService.CRYPTOMINERS_ID]: "cryptominers",
        [Ci.nsITrackingDBService.SUSPICIOUS_FINGERPRINTERS_ID]: "fingerprinters",
      };
      const now = Date.now();
      const rows = await service.getEventsByDateRange(now - (days - 1) * DAY, now);
      const kinds = { trackers: 0, cookies: 0, social: 0, fingerprinters: 0, cryptominers: 0 };
      const byDay = new Map();
      for (const row of rows) {
        const kind = names[row.getResultByName("type")];
        const count = Number(row.getResultByName("count"));
        const day = String(row.getResultByName("timestamp")).slice(0, 10);
        if (kind) kinds[kind] += count;
        byDay.set(day, (byDay.get(day) ?? 0) + count);
      }
      const list = [];
      for (let back = days - 1; back >= 0; back -= 1) {
        const day = new Date(now - back * DAY).toISOString().slice(0, 10);
        list.push({ day, count: byDay.get(day) ?? 0 });
      }
      const since = await service.getEarliestRecordedDate();
      return {
        level: pref.string("browser.contentblocking.category", "standard"),
        total: await service.sumAllEvents(),
        since: since ? Number(since) : null,
        kinds, days: list,
      };
    });
  },

  /** The browser's own protections as they are set now. */
  settings() {
    return attempt(async () => {
      const seccomp = (() => { try { return Services.sysinfo.getPropertyAsBool("HasSeccompBPF"); } catch { return null; } })();
      const lists = ["google5", "google4"].some(name => {
        try {
          const address = Services.urlFormatter.formatURLPref(`browser.safebrowsing.provider.${name}.updateURL`);
          return address.startsWith("https:") && !/no-google|key=(&|$)/.test(address);
        } catch { return false; }
      });
      const trr = pref.int("network.trr.mode", 0);
      return {
        httpsOnly: pref.bool("dom.security.https_only_mode", false) ? "all"
          : pref.bool("dom.security.https_only_mode_pbm", false) ? "private"
            : pref.bool("dom.security.https_first", false) ? "first" : "off",
        // The lists come from Google and need the build's key; without it nothing is blocked, whatever the setting says.
        malware: !lists ? "none" : pref.bool("browser.safebrowsing.malware.enabled", false) && pref.bool("browser.safebrowsing.phishing.enabled", false) ? "on" : "off",
        downloads: !lists ? "none" : pref.bool("browser.safebrowsing.downloads.enabled", false) ? "on" : "off",
        // Firefox's own page sandbox: its level, and whether this kernel can enforce it.
        sandbox: { level: Services.appinfo.effectiveContentSandboxLevel ?? pref.int("security.sandbox.content.level", 0), kernel: seccomp },
        siteIsolation: Services.appinfo.fissionAutostart,
        ocsp: pref.int("security.OCSP.enabled", 0) > 0 || pref.bool("security.remote_settings.crlite_filters.enabled", false),
        dns: trr === 2 || trr === 3 ? "encrypted" : trr === 5 ? "off" : "system",
        dnsProvider: (() => { try { return new URL(Services.dns.currentTrrURI || pref.string("network.trr.uri", "")).host; } catch { return ""; } })(),
      };
    });
  },

  /** One browser's connection, from its security state: never guessed from the address. */
  connection(browser) {
    const uri = browser.currentURI;
    const secured = browser.securityUI;
    const flags = secured?.state ?? 0;
    const { STATE_IS_SECURE, STATE_IS_BROKEN, STATE_IS_INSECURE, STATE_CERT_USER_OVERRIDDEN, STATE_LOADED_MIXED_ACTIVE_CONTENT } = Ci.nsIWebProgressListener;
    const info = secured?.secInfo;
    let state = "not-verified";
    if (flags & STATE_IS_BROKEN || flags & STATE_LOADED_MIXED_ACTIVE_CONTENT) state = "partly";
    else if (flags & STATE_CERT_USER_OVERRIDDEN) state = "exception";
    else if (flags & STATE_IS_SECURE) state = "secure";
    else if (flags & STATE_IS_INSECURE) state = "not-secure";
    const protocols = { [Ci.nsITransportSecurityInfo.TLS_VERSION_1_2]: "TLS 1.2", [Ci.nsITransportSecurityInfo.TLS_VERSION_1_3]: "TLS 1.3" };
    const certificate = info?.serverCert;
    return {
      host: (() => { try { return uri.displayHost; } catch { return ""; } })(),
      state,
      protocol: info ? protocols[info.protocolVersion] ?? "" : "",
      issuer: certificate?.issuerOrganization || certificate?.issuerCommonName || "",
      expires: certificate ? certificate.validity.notAfter / 1000 : null,
    };
  },

  /** The trackers Firefox has blocked on one open page, from the page's own blocking log. */
  blockedOn(browser) {
    try {
      const log = JSON.parse(browser.getContentBlockingLog() || "{}");
      const { STATE_BLOCKED_TRACKING_CONTENT, STATE_COOKIES_BLOCKED_TRACKER, STATE_COOKIES_BLOCKED_SOCIALTRACKER,
        STATE_BLOCKED_SOCIALTRACKING_CONTENT, STATE_BLOCKED_FINGERPRINTING_CONTENT, STATE_BLOCKED_CRYPTOMINING_CONTENT,
        STATE_BLOCKED_SUSPICIOUS_FINGERPRINTING } = Ci.nsIWebProgressListener;
      const wanted = [STATE_BLOCKED_TRACKING_CONTENT, STATE_COOKIES_BLOCKED_TRACKER, STATE_COOKIES_BLOCKED_SOCIALTRACKER,
        STATE_BLOCKED_SOCIALTRACKING_CONTENT, STATE_BLOCKED_FINGERPRINTING_CONTENT, STATE_BLOCKED_CRYPTOMINING_CONTENT,
        STATE_BLOCKED_SUSPICIOUS_FINGERPRINTING];
      let blocked = 0;
      for (const actions of Object.values(log)) if (actions.some(([state, happened]) => happened && wanted.includes(state))) blocked += 1;
      return blocked;
    } catch {
      return null;
    }
  },

  /** The sites open in one window: connection and what was blocked, one row a site. */
  openSites(window) {
    const seen = new Map();
    for (const tab of window.gBrowser?.tabs ?? []) {
      const browser = tab.linkedBrowser;
      if (tab.closing || !tab.linkedPanel || !["http", "https"].includes(browser?.currentURI?.scheme)) continue;
      const connection = this.connection(browser);
      const row = { ...connection, blocked: this.blockedOn(browser), protected: !this.excepted(browser) };
      const key = `${row.host} ${row.state}`;
      const known = seen.get(key);
      if (!known) seen.set(key, row);
      else if (row.blocked !== null) known.blocked = Math.max(known.blocked ?? 0, row.blocked);
    }
    return [...seen.values()];
  },

  /** Whether the person turned tracking protection off for this page's site. */
  excepted(browser) {
    try {
      const permission = lazy.PrivateBrowsingUtils.isBrowserPrivate(browser) ? "trackingprotection-pb" : "trackingprotection";
      return Services.perms.testExactPermissionFromPrincipal(browser.contentPrincipal, permission) === Services.perms.ALLOW_ACTION;
    } catch {
      return false;
    }
  },

  /** Every permission kept for a site. Session-only and private ones are left out by Firefox itself. */
  permissions() {
    return attempt(async () => {
      const known = new Set(lazy.SitePermissions.listPermissions());
      const rows = [];
      for (const each of Services.perms.all) {
        const id = each.type.split(lazy.SitePermissions.PERM_KEY_DELIMITER)[0];
        if (!known.has(id) || !["http", "https"].includes(each.principal.scheme) || each.principal.privateBrowsingId) continue;
        const { SCOPE_PERSISTENT, UNKNOWN } = lazy.SitePermissions;
        if (each.capability === UNKNOWN || each.expireType === Services.perms.EXPIRE_SESSION) continue;
        rows.push({
          site: each.principal.URI.displayHostPort, origin: each.principal.origin, type: each.type,
          label: lazy.SitePermissions.getPermissionLabel(each.type) || each.type,
          state: lazy.SitePermissions.getCurrentStateLabel(each.capability, id, SCOPE_PERSISTENT) || "",
          capability: each.capability, expireType: each.expireType, expireTime: each.expireTime,
        });
      }
      return rows.sort((a, b) => a.site.localeCompare(b.site) || a.label.localeCompare(b.label));
    });
  },
  removePermission(row) {
    const principal = Services.scriptSecurityManager.createContentPrincipalFromOrigin(row.origin);
    Services.perms.removeFromPrincipal(principal, row.type);
  },
  restorePermission(row) {
    const principal = Services.scriptSecurityManager.createContentPrincipalFromOrigin(row.origin);
    Services.perms.addFromPrincipal(principal, row.type, row.capability, row.expireType, row.expireTime);
  },

  /** What sites keep on this device, largest first. */
  siteData() {
    return attempt(async () => {
      await lazy.SiteDataManager.updateSites();
      const sites = await lazy.SiteDataManager.getSites();
      return {
        cache: await lazy.SiteDataManager.getCacheSize().catch(() => null),
        sites: sites.map(site => ({ site: site.baseDomain, usage: site.usage, cookies: site.cookies.length, lastUsed: site.lastAccessed.getTime() }))
          .sort((a, b) => b.usage - a.usage || b.cookies - a.cookies || a.site.localeCompare(b.site)),
      };
    });
  },
  removeSiteData: site => lazy.SiteDataManager.remove(site),

  /** Extensions that are on, with whether Firefox checked their signature. */
  extensions() {
    return attempt(async () => (await lazy.AddonManager.getAddonsByTypes(["extension"]))
      .filter(each => !each.isBuiltin && !each.isSystem && !each.hidden)
      .map(each => ({ name: each.name, version: each.version, on: each.isActive, signed: each.signedState >= lazy.AddonManager.SIGNEDSTATE_SIGNED })));
  },

  /** What is installed: Vela's package as dpkg has it, and the engine inside. */
  version() {
    return attempt(async () => ({
      package: Services.prefs.getDefaultBranch("").getStringPref("vela.package.version", ""),
      engine: AppConstants.MOZ_APP_VERSION_DISPLAY || Services.appinfo.version,
      firefox: Services.appinfo.platformVersion,
    }));
  },
};
