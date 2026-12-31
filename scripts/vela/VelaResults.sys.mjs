/* The address bar's results by kind: the best match, then open tabs, bookmarks and history, and search, each under its name.
 * Firefox's own search finds and ranks them; here each kind keeps that order and only stands together.
 */
const { UrlbarMuxerStandard } = ChromeUtils.importESModule("moz-src:///browser/components/urlbar/UrlbarMuxerStandard.sys.mjs");
const { UrlbarShared } = ChromeUtils.importESModule("chrome://browser/content/urlbar/UrlbarShared.mjs");
const ON = "vela.mods.urlbar";
const { RESULT_TYPE: TYPE, RESULT_SOURCE: SOURCE } = UrlbarShared;

/** The kind a result stands under, or "" for one that keeps no company (the best match, tips, actions). */
export function kindOf(result) {
  if (!result || result.heuristic) return "";
  if (result.type === TYPE.TAB_SWITCH) return "Open tabs";
  if (result.type === TYPE.REMOTE_TAB) return "Tabs from other devices";
  if (result.type === TYPE.SEARCH) return result.providerName === "UrlbarProviderTokenAliasEngines" ? "" : "Search";
  if (result.type === TYPE.URL && [SOURCE.HISTORY, SOURCE.BOOKMARKS].includes(result.source)) return "Bookmarks and history";
  return "";
}
const ORDER = ["", "Open tabs", "Bookmarks and history", "Tabs from other devices", "Search"];

export const VelaResults = {
  start() {
    if (this.started) return;
    this.started = true;
    const sort = UrlbarMuxerStandard.sort;
    UrlbarMuxerStandard.sort = function (context, ...rest) {
      const out = sort.call(this, context, ...rest);
      if (Services.prefs.getBoolPref(ON, true) && context.searchString && !context.searchMode && context.results) {
        // A stable sort: inside a kind nothing changes places.
        context.results = [...context.results].sort((a, b) => ORDER.indexOf(kindOf(a)) - ORDER.indexOf(kindOf(b)));
      }
      return out;
    };
  },
  /** Names the kinds in a window's list, over the first row of each. Returns what stops it. */
  follow(window) {
    const rows = window.gURLBar?.view?.panel?.querySelector(".urlbarView-results");
    if (!rows) return () => {};
    const name = () => {
      let last = "";
      const typed = Boolean(window.gURLBar.value) && Services.prefs.getBoolPref(ON, true);
      for (const row of rows.children) {
        if (row.hidden || row.style.display === "none") { row.removeAttribute("vela-kind"); continue; }
        const kind = typed ? kindOf(row.result) : "";
        const says = kind && kind !== last ? kind : "";
        if (says) row.setAttribute("vela-kind", says); else row.removeAttribute("vela-kind");
        row.toggleAttribute("vela-best", typed && Boolean(row.result?.heuristic));
        // The name is drawn by the row, so a screen reader is told it by the result.
        const inner = row.querySelector(".urlbarView-row-inner");
        if (kind) inner?.setAttribute("aria-description", kind); else inner?.removeAttribute("aria-description");
        last = kind;
      }
    };
    const watch = new window.MutationObserver(name);
    watch.observe(rows, { childList: true, subtree: true, attributes: true, attributeFilter: ["type", "stale", "hidden"] });
    return () => watch.disconnect();
  },
};
