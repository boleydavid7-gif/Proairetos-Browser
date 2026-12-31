/* The page shown once, in a new profile (about:vela#welcome). A profile that was here before is never shown it. */
const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  MigrationUtils: "moz-src:///browser/components/migration/MigrationUtils.sys.mjs",
  ProfileAge: "resource://gre/modules/ProfileAge.sys.mjs",
});
const DONE = "vela.first.done";
const NEW_MS = 24 * 3600 * 1000;

export const VelaFirst = {
  async offer(window, open) {
    if (Services.prefs.getBoolPref(DONE, false)) return;
    // The window's first tabs are put in place first, or they would take this page's.
    await Promise.all([window.delayedStartupPromise, window.SessionStore.promiseInitialized, window.gZenWorkspaces?.promiseInitialized]);
    const created = await lazy.ProfileAge().then(age => age.created).catch(() => 0);
    // Asked once: another window, or closing the page, doesn't bring it back.
    if (Services.prefs.getBoolPref(DONE, false) || window.closed) return;
    Services.prefs.setBoolPref(DONE, true);
    if (Date.now() - created < NEW_MS) open("welcome");
  },
  /** Firefox's own import: bookmarks, passwords and history from the browsers on this device, or a file. */
  bringIn(window) { return lazy.MigrationUtils.showMigrationWizard(window, { entrypoint: lazy.MigrationUtils.MIGRATION_ENTRYPOINTS.UNKNOWN }); },
};
