/* Proairetos's apps, for the Apps panel. The list is written by scripts/update-vela-apps.mjs. */
// BEGIN GENERATED APPS
export const PROAIRETOS_APPS = [
  {"id":"proairetos","name":"Proairetos","path":"/","line":"A calm planner for your days"},
  {"id":"askesis","name":"Askesis","path":"/askesis/","line":"A running plan for any level"},
  {"id":"hydros","name":"Hydros","path":"/hydros/","line":"Water and drink tracking"},
  {"id":"soma","name":"Soma","path":"/soma/","line":"Recipes, meal plans and groceries"},
  {"id":"oikonomia","name":"Oikonomia","path":"/oikonomia/","line":"Bills, budgets and spending"},
  {"id":"poreia","name":"Poreia","path":"/poreia/","line":"Trip planning and time off"},
  {"id":"theoria","name":"Theoria","path":"/theoria/","line":"Books, PDFs and highlights"},
  {"id":"diaita","name":"Diaita","path":"/diaita/","line":"Sleep planning for any schedule"},
  {"id":"philia","name":"Philia","path":"/philia/","line":"Birthdays and staying in touch"},
  {"id":"ergon","name":"Ergon","path":"/ergon/","line":"Shared household chores"},
  {"id":"therapeia","name":"Therapeia","path":"/therapeia/","line":"Medicines and appointments"},
  {"id":"dynamis","name":"Dynamis","path":"/dynamis/","line":"Strength training and mobility"},
  {"id":"ktema","name":"Ktema","path":"/ktema/","line":"Important records and home upkeep"},
  {"id":"phyton","name":"Phyton","path":"/phyton/","line":"Plant care and reminders"},
  {"id":"mneme","name":"Mneme","path":"/mneme/","line":"Notes, collections and voice notes"},
  {"id":"melete","name":"Meletē","path":"/melete/","line":"Study time and subjects"},
];
// END GENERATED APPS
const ORIGIN = "https://proairetos.com";
const PINS = "vela.apps.pinned";
const FIRST_PINS = ["proairetos", "mneme", "theoria"];
const plain = text => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export const VelaApps = {
  get(id) { return PROAIRETOS_APPS.find(app => app.id === id); },
  /** Pinned apps first in their order, then the rest by name; only those holding every word of `search`. */
  list(search = "") {
    const pins = this.pins();
    const rest = PROAIRETOS_APPS.filter(app => !pins.includes(app.id)).sort((a, b) => a.name.localeCompare(b.name));
    const words = plain(search).trim().split(/\s+/).filter(Boolean);
    return [...pins.map(id => this.get(id)), ...rest].filter(app => words.every(word => plain(`${app.name} ${app.line}`).includes(word)))
      .map(app => ({ ...app, pinned: pins.includes(app.id) }));
  },
  pins() {
    try {
      const pins = JSON.parse(Services.prefs.getStringPref(PINS, JSON.stringify(FIRST_PINS)));
      if (Array.isArray(pins)) return [...new Set(pins.filter(id => this.get(id)))];
    } catch { /* The starting pins, when the setting cannot be read. */ }
    return FIRST_PINS;
  },
  setPinned(id, pinned) {
    const pins = this.pins().filter(each => each !== id);
    Services.prefs.setStringPref(PINS, JSON.stringify(pinned ? [...pins, id] : pins));
  },
  icon: id => `chrome://browser/content/vela-apps/${id === "proairetos" ? "proairetos.png" : `${id}.svg`}`,
  /** In the tab that has it already (same container), else in a new tab beside the one in view. */
  open(window, id) {
    const app = this.get(id);
    if (!app) return;
    const { gBrowser } = window;
    const url = new URL(app.path, ORIGIN);
    const container = tab => Number(tab?.getAttribute("usercontextid") || 0);
    const userContextId = container(gBrowser.selectedTab);
    const other = gBrowser.visibleTabs.find(tab => {
      if (tab.closing || container(tab) !== userContextId) return false;
      const current = URL.parse(tab.linkedBrowser?.currentURI?.spec ?? "");
      return current?.origin === url.origin && (current.pathname === url.pathname || (url.pathname !== "/" && current.pathname.startsWith(url.pathname)));
    });
    if (other) gBrowser.selectedTab = other;
    else window.openWebLinkIn(url.href, "tab", { userContextId, inBackground: false });
  },
};
