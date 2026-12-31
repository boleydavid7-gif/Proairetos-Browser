/* ProairetOS in the address bar: what the person has there (records, the added apps', files) that matches the words typed,
 * under its own name among the results. Off until turned on (vela.search.proairetos), never in a private window. The
 * words go to ProairetOS on this device alone, through the folder the two share (VelaBridge.sys.mjs), once typing
 * rests; it answers with titles and what each is, and opens the one chosen. Nothing is kept in Vela.
 */
import { UrlbarProvider } from "moz-src:///browser/components/urlbar/UrlbarUtils.sys.mjs";
import { setTimeout } from "resource://gre/modules/Timer.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  UrlbarResult: "chrome://browser/content/urlbar/UrlbarResult.mjs",
  UrlbarShared: "chrome://browser/content/urlbar/UrlbarShared.mjs",
  VelaBridge: "chrome://browser/content/vela/VelaBridge.sys.mjs",
  VelaHub: "chrome://browser/content/vela/VelaHub.sys.mjs",
});
export const SEARCH = "vela.search.proairetos";
export const FOUND = "velaFound";
/** Typing rests this long before anything is asked. */
const REST = 140;
const MOST_MS = 2500;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

/** An address, or part of one: that is for the web alone. */
const isAddress = text => /^[a-z][a-z\d+.-]*:/i.test(text) || (!/\s/.test(text) && /[./]/.test(text));

export class VelaFoundProvider extends UrlbarProvider {
  #query = 0;
  get name() { return FOUND; }
  get type() { return lazy.UrlbarShared.PROVIDER_TYPE.PROFILE; }
  async isActive(context) {
    if (!Services.prefs.getBoolPref(SEARCH, false) || context.isPrivate || context.sapName !== "urlbar" || context.searchMode) return false;
    const text = context.trimmedSearchString;
    return text.length > 1 && text.length <= 200 && !isAddress(text) && lazy.VelaHub.can("search");
  }
  async startQuery(context, add) {
    const mine = ++this.#query;
    await pause(REST);
    if (mine !== this.#query) return;
    const id = lazy.VelaHub.newToken();
    if (!(await lazy.VelaBridge.writeShared("search.json", { format: 1, id, words: context.trimmedSearchString }))) return;
    for (const end = Date.now() + MOST_MS; Date.now() < end;) {
      await pause(50);
      if (mine !== this.#query) return;
      const value = await lazy.VelaBridge.readShared("found.json");
      if (value?.format !== 1 || value.id !== id) continue;
      await lazy.VelaBridge.removeShared("found.json");
      if (mine !== this.#query) return;
      for (const row of (Array.isArray(value.rows) ? value.rows : []).slice(0, 6)) {
        if (!/^\d{1,9}$/.test(row?.id) || typeof row.title !== "string" || !row.title) continue;
        add(this, new lazy.UrlbarResult({ type: lazy.UrlbarShared.RESULT_TYPE.DYNAMIC, source: lazy.UrlbarShared.RESULT_SOURCE.OTHER_LOCAL,
          payload: { dynamicType: FOUND, row: row.id, title: row.title.slice(0, 200), label: String(row.label ?? "").slice(0, 80), app: String(row.app ?? "") } }));
      }
      return;
    }
    // Not taken: taken back, so the words do not wait there.
    await lazy.VelaBridge.removeShared("search.json");
  }
  cancelQuery() { this.#query++; }
  getViewTemplate() {
    return { attributes: { selectable: true }, children: [{ name: "content", tag: "span", attributes: { class: "urlbarView-no-wrap" }, children: [
      { name: "icon", tag: "span", attributes: { class: "vela-found__icon", "aria-hidden": "true" } },
      { name: "title", tag: "span", attributes: { class: "urlbarView-title" } },
      { name: "label", tag: "span", attributes: { class: "vela-found__label" } },
    ] }] };
  }
  getViewUpdate({ payload }) {
    return { icon: { attributes: { "data-files": payload.app === "files" ? "true" : null } }, title: { textContent: payload.title }, label: { textContent: payload.label } };
  }
  onEngagement(_context, controller, { result }) {
    const window = controller?.browserWindow;
    void lazy.VelaHub.ask({ what: "found", id: result.payload.row }, 8000).then(why => {
      if (why) window?.velaSay?.(why === "locked" ? "Your account is locked in ProairetOS." : "ProairetOS couldn’t open that.");
    });
  }
}
