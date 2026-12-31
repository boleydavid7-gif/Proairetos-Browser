/* Two to four pages beside each other. The view itself is Zen's (gZenViewSplitter); this is what makes it reachable:
 * the toolbar button's menu, and the places a tab dragged onto the page can be let go.
 */
const HTML = "http://www.w3.org/1999/xhtml";
const HOME_ICON = "chrome://browser/content/vela-logo.svg";
const PAGE_ICON = "chrome://browser/content/vela-icons/page.svg";
/** The most open tabs the menu names; more are found by dragging or from the tab's own menu. */
const LISTED = 12;

export class VelaSplit {
  /** `tabs()` are the tabs in view, `isHome(tab)` the start page, `icon(tab)` a picture safe to show in the window. */
  constructor(window, { xul, tabs, isHome, icon }) {
    Object.assign(this, { window, xul, tabs, isHome, icon });
    this.menu = xul("menupopup", { id: "vela-split-menu", position: "after_end" });
    this.menu.addEventListener("popupshowing", event => { if (event.target === this.menu) this.fill(); });
  }

  get splitter() { return this.window.gZenViewSplitter; }
  /** The split a tab stands in, if any. */
  of(tab) { return this.splitter?._data.find(each => each.tabs.includes(tab)) ?? null; }
  /** Whether a tab can stand beside another one. */
  can(tab) { return Boolean(tab && !tab.closing && !tab.hidden && !tab.hasAttribute("zen-empty-tab") && !this.of(tab)); }

  /** Puts `tab` beside `partner`, on the side named. A partner already in a split view takes it in there. */
  beside(partner, tab, side = "right") {
    const first = side === "left" || side === "top";
    const lines = side === "top" || side === "bottom" ? "hsep" : "vsep";
    this.splitter.splitTabs(first ? [tab, partner] : [partner, tab], this.of(partner) ? undefined : lines, first ? 0 : 1);
  }

  /* ---------- The button's menu ---------- */
  fill() {
    const { gBrowser } = this.window, now = gBrowser.selectedTab, split = this.of(now);
    const item = (label, run, more = {}) => {
      const element = this.xul("menuitem", { label, ...more });
      element.addEventListener("command", run);
      return element;
    };
    // The tab is taken in once the menu has closed, so the page it stands in has the keyboard.
    const add = tab => this.window.setTimeout(() => this.beside(gBrowser.selectedTab, tab), 0);
    const others = () => [
      ...this.tabs().filter(tab => tab !== now && this.can(tab)).slice(0, LISTED).map(tab => item(this.isHome(tab) ? "Vela" : tab.label || "New tab", () => add(tab),
        { class: "menuitem-iconic", crop: "end", image: this.isHome(tab) ? HOME_ICON : this.icon(tab) || PAGE_ICON })),
      item("New tab", () => add(gBrowser.addTrustedTab("about:newtab")), { class: "menuitem-iconic", image: "chrome://browser/content/vela-icons/plus.svg" }),
    ];
    if (!split) {
      if (!this.can(now)) { this.menu.replaceChildren(item("This page can’t be split", () => {}, { disabled: "true" })); return; }
      this.menu.replaceChildren(this.xul("label", { class: "vela-menu-heading", value: "Open beside this page" }), ...others());
      return;
    }
    const layouts = [["vsep", "Side by side", "split"], ["hsep", "Stacked", "split-stacked"], ...(split.tabs.length > 2 ? [["grid", "Grid", "split-grid"]] : [])];
    const more = this.xul("menu", { label: "Add a tab", class: "menu-iconic", image: "chrome://browser/content/vela-icons/plus.svg" });
    const list = this.xul("menupopup");
    list.append(...others());
    more.append(list);
    this.menu.replaceChildren(
      ...layouts.map(([type, label, name]) => item(label, () => this.splitter.splitTabs([...split.tabs], type, split.tabs.indexOf(now)), {
        class: "menuitem-iconic", image: `chrome://browser/content/vela-icons/${name}.svg`, "aria-checked": String(split.gridType === type), ...(split.gridType === type ? { "vela-chosen": "true" } : {}),
      })),
      this.xul("menuseparator"),
      ...(split.tabs.length < this.splitter.MAX_TABS ? [more] : []),
      item("End split view", () => this.splitter.unsplitCurrentView(), { class: "menuitem-iconic", image: "chrome://browser/content/vela-icons/close.svg" }));
  }

  /* ---------- A tab dragged onto the page ---------- */
  /** Where the pointer is on the page: a side of it, or null when it is not over the page or nothing can go there. */
  side(event, tab, partner) {
    if (!partner || partner === tab || !this.can(tab) || partner.closing || partner.hasAttribute("zen-empty-tab")) return null;
    const room = this.of(partner);
    if (room && room.tabs.length >= this.splitter.MAX_TABS) return null;
    const box = this.window.gBrowser.tabpanels.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width, y = (event.clientY - box.top) / box.height;
    if (x < 0 || x > 1 || y < 0.04 || y > 1) return null;
    if (room) return "all";
    if (x > 0.25 && x < 0.75 && y > 0.75) return "bottom";
    if (x > 0.25 && x < 0.75 && y < 0.25) return "top";
    return x < 0.5 ? "left" : "right";
  }
  /** Shows where the tab would go, and its name at the pointer. */
  offer(event, tab, side) {
    const { document, gBrowser } = this.window;
    if (!this.zone) {
      this.zone = document.createElementNS(HTML, "div");
      this.zone.id = "vela-split-zone";
      this.held = document.createElementNS(HTML, "div");
      this.held.id = "vela-split-held";
      this.held.textContent = this.isHome(tab) ? "Vela" : tab.label || "New tab";
      document.documentElement.append(this.zone, this.held);
    }
    const box = gBrowser.tabpanels.getBoundingClientRect();
    const half = { left: [0, 0, 1, 2], right: [1, 0, 1, 2], top: [0, 0, 2, 1], bottom: [0, 1, 2, 1], all: [0, 0, 2, 2] }[side];
    Object.assign(this.zone.style, { left: `${box.left + half[0] * box.width / 2}px`, top: `${box.top + half[1] * box.height / 2}px`, width: `${half[2] * box.width / 2}px`, height: `${half[3] * box.height / 2}px` });
    Object.assign(this.held.style, { left: `${event.clientX}px`, top: `${event.clientY}px` });
  }
  putAway() {
    this.zone?.remove();
    this.held?.remove();
    this.zone = this.held = null;
  }
}
