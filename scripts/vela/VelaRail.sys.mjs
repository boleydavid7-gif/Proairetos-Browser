/* The sidebar's rail: which places it holds and in what order, how wide it is, and its light. Its panels are Firefox's own
 * sidebar (SidebarController), so they push the page aside, take a width the person drags, and close the usual ways.
 *   vela.rail.items      the places, in order (JSON)
 *   vela.rail.expanded   names beside the icons
 *   vela.rail.labels     names under the icons, while not expanded
 *   vela.rail.hidden     no rail at all
 */
import { mirrorColors } from "chrome://browser/content/vela/VelaPalette.sys.mjs";

const PANEL = "chrome://browser/content/vela/vela-panel.html?panel=";
/** Every place the rail can hold. `panel` opens in the sidebar, `page` in a tab. */
export const DESTINATIONS = [
  { id: "home", name: "Home", icon: "home" },
  { id: "workspaces", name: "Workspaces", icon: "workspaces", panel: "velaWorkspacesSidebar", own: true },
  { id: "apps", name: "Apps", icon: "grid", panel: "velaAppsSidebar", own: true },
  { id: "bookmarks", name: "Bookmarks", icon: "bookmarks", panel: "viewBookmarksSidebar" },
  { id: "history", name: "History", icon: "history", panel: "viewHistorySidebar" },
  { id: "downloads", name: "Downloads", icon: "downloads", panel: "velaDownloadsSidebar", own: true },
  { id: "devices", name: "Tabs from other devices", short: "Devices", icon: "devices", panel: "velaDevicesSidebar", own: true, off: true },
  { id: "extensions", name: "Extensions", icon: "extensions", page: "about:addons" },
];
const ITEMS = "vela.rail.items";
const FIRST = DESTINATIONS.filter(each => !each.off).map(each => each.id);

/** The places in the rail, in order. Unknown ones are left out; a setting that cannot be read is the usual rail. */
export function railItems() {
  try {
    const items = JSON.parse(Services.prefs.getStringPref(ITEMS, ""));
    if (Array.isArray(items)) return [...new Set(items)].filter(id => DESTINATIONS.some(each => each.id === id));
  } catch { /* Not set. */ }
  return [...FIRST];
}
export function setRailItems(items) {
  if (JSON.stringify(items) === JSON.stringify(FIRST)) Services.prefs.clearUserPref(ITEMS);
  else Services.prefs.setStringPref(ITEMS, JSON.stringify(items));
}
export function moveRailItem(id, to) {
  const items = railItems();
  const from = items.indexOf(id);
  if (from < 0) return;
  items.splice(from, 1);
  items.splice(Math.max(0, Math.min(to, items.length)), 0, id);
  setRailItems(items);
}

const on = (name, fallback = false) => Services.prefs.getBoolPref("vela.rail." + name, fallback);
const HOME = new Set(["about:home", "about:newtab", "about:blank", "about:privatebrowsing"]);

export class VelaRail {
  #window; #root; #xul; #cleanup; #rail; #light; #list; #settings;
  #buttons = new Map();
  #drag = null;
  #dragged = false;

  /** `parts` are the window script's: `xul`, `signal`, `watchPref`, `cleanup` (run as the window closes), `openVela`, `shaped`. */
  constructor(window, parts) {
    this.#window = window;
    this.#root = window.document.documentElement;
    this.#xul = parts.xul;
    this.#cleanup = parts.cleanup;
    this.parts = parts;
    this.#registerPanels();
    this.#build();
    this.#listen();
    this.#fill();
  }

  // ---------- Panels ----------
  #registerPanels() {
    const { SidebarController } = this.#window;
    if (!SidebarController) return;
    for (const each of DESTINATIONS) {
      if (!each.own || SidebarController.sidebars.has(each.panel)) continue;
      SidebarController.sidebars.set(each.panel, SidebarController.makeSidebar({
        name: "vela-" + each.id, url: PANEL + each.id, iconUrl: `chrome://browser/content/vela-icons/${each.icon}.svg`, title: each.name,
      }, each.panel));
    }
  }

  // ---------- The rail ----------
  #build() {
    const xul = this.#xul;
    this.#rail = xul("vbox", { id: "vela-rail", role: "toolbar", "aria-label": "Sidebar", "aria-orientation": "vertical" });
    this.#light = xul("box", { id: "vela-rail-light" });
    this.#list = xul("vbox", { id: "vela-rail-items" });
    this.#settings = this.#item({ id: "settings", name: "Vela settings", short: "Settings", icon: "settings", page: "about:vela" });
    this.#rail.append(this.#light, this.#list, xul("box", { id: "vela-rail-spacer" }), this.#settings);
    this.#window.document.getElementById("navigator-toolbox").append(this.#rail);
    this.#cleanup(() => this.#rail.remove());
  }
  #item(place) {
    const { document } = this.#window;
    const button = this.#xul("toolbarbutton", { id: "vela-rail-" + place.id, class: "vela-rail-button", "aria-label": place.name, tooltiptext: place.name, tabindex: "-1" });
    button.style.listStyleImage = `url("chrome://browser/content/vela-icons/${place.icon}.svg")`;
    button.setAttribute("label", place.short ?? place.name);
    button.velaPlace = place;
    button.addEventListener("command", () => {
      // The click that ends a drag opens nothing.
      if (this.#dragged) this.#dragged = false; else this.open(place);
    });
    button.addEventListener("keydown", event => this.#onKey(event, button));
    button.addEventListener("contextmenu", event => this.#menu(event, place));
    if (place.id !== "settings") this.#dragging(button);
    if (place.id === "workspaces") {
      // The workspace in use stands for the place: a button with children of its own draws neither its icon nor its label.
      const mark = document.createElementNS("http://www.w3.org/1999/xhtml", "span");
      mark.className = "vela-rail-mark";
      button.append(mark, this.#xul("label", { class: "toolbarbutton-text", crop: "end" }));
    }
    return button;
  }
  #fill() {
    const wanted = railItems();
    for (const [id, button] of this.#buttons) if (!wanted.includes(id)) { button.remove(); this.#buttons.delete(id); }
    for (const id of wanted) {
      if (!this.#buttons.has(id)) this.#buttons.set(id, this.#item(DESTINATIONS.find(each => each.id === id)));
      this.#list.append(this.#buttons.get(id));
    }
    this.#shape();
    this.workspace();
    this.update();
  }
  /** hidden, compact, labels or expanded. A narrow window keeps the page's room: names go away first. */
  #shape() {
    const width = this.#window.innerWidth;
    const shape = on("hidden") ? "hidden" : on("expanded") && width >= 760 ? "expanded" : on("labels") && width >= 560 ? "labels" : "compact";
    if (this.#root.getAttribute("vela-rail") === shape) return;
    this.#root.setAttribute("vela-rail", shape);
    this.parts.shaped(shape);
  }
  get shape() { return this.#root.getAttribute("vela-rail"); }
  /** The button at the window's start: the rail comes back when it is hidden, else opens or folds. */
  toggle() {
    if (on("hidden")) Services.prefs.setBoolPref("vela.rail.hidden", false);
    else Services.prefs.setBoolPref("vela.rail.expanded", !on("expanded"));
  }

  open(place) {
    const { SidebarController, gBrowser } = this.#window;
    if (place.panel) { void SidebarController.toggle(place.panel); return; }
    if (place.id === "home") {
      const { selectedBrowser } = gBrowser;
      if (!this.#isHome()) selectedBrowser.fixupAndLoadURIString("about:home", { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
      return;
    }
    if (place.id === "extensions" && this.#window.BrowserAddonUI?.openAddonsMgr) { this.#window.BrowserAddonUI.openAddonsMgr(); return; }
    this.#window.switchToTabHavingURI(place.page, true, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(), ignoreFragment: "whenComparing" });
  }
  #address() { return (this.#window.gBrowser.selectedBrowser.currentURI?.spec ?? "").split(/[?#]/)[0]; }
  #isHome() { return HOME.has(this.#address()); }

  /** The open panel's place, else the page's own. */
  update() {
    const { SidebarController } = this.#window;
    const panel = SidebarController?.isOpen ? SidebarController.lastOpenedId : null;
    const address = this.#address();
    const current = DESTINATIONS.find(each => panel && each.panel === panel)?.id
      ?? (address === "about:vela" ? "settings" : address === "about:addons" ? "extensions" : this.#isHome() ? "home" : null);
    let lit = null;
    for (const button of [...this.#buttons.values(), this.#settings]) {
      const here = button.velaPlace.id === current;
      if (here) button.setAttribute("aria-current", "true"); else button.removeAttribute("aria-current");
      if (button.velaPlace.panel) button.setAttribute("aria-expanded", String(here));
      if (here) lit = button;
    }
    this.#rail.toggleAttribute("vela-lit", Boolean(lit));
    if (lit) {
      // XUL elements have no offsetTop.
      const box = lit.getBoundingClientRect();
      this.#light.style.setProperty("--y", `${box.top - this.#rail.getBoundingClientRect().top}px`);
      this.#light.style.setProperty("--h", `${box.height}px`);
    }
    // The first place is only shown; after that the light travels.
    if (!this.#rail.hasAttribute("vela-ready")) this.#window.requestAnimationFrame(() => this.#rail.setAttribute("vela-ready", "true"));
    // One stop for the Tab key: the place in view, else the first; the arrows move from there.
    const stop = lit ?? this.#list.firstElementChild ?? this.#settings;
    if (!this.#rail.contains(this.#window.document.activeElement)) for (const button of [...this.#buttons.values(), this.#settings]) button.setAttribute("tabindex", button === stop ? "0" : "-1");
  }

  /** The workspace in use, by its icon and name. */
  workspace() {
    const button = this.#buttons.get("workspaces");
    if (!button) return;
    const manager = this.#window.gZenWorkspaces;
    const list = manager?.workspaceEnabled && !manager.privateWindowOrDisabled ? manager.getWorkspaces() : [];
    const current = list.find(space => space.uuid === manager.activeWorkspace);
    const mark = button.querySelector(".vela-rail-mark");
    const icon = current?.icon ?? "";
    const drawn = /^chrome:\/\/browser\/skin\/zen-icons\/[\w./-]+\.svg$/.test(icon);
    mark.textContent = !current ? "" : drawn ? "" : icon && icon.length <= 8 ? icon : (current.name.trim()[0] ?? "").toUpperCase();
    mark.style.setProperty("--icon", drawn ? `url("${icon}")` : current ? "none" : 'url("chrome://browser/content/vela-icons/workspaces.svg")');
    button.querySelector(".toolbarbutton-text").setAttribute("value", current?.name ?? "Workspaces");
    const text = current ? `Workspace: ${current.name}` : "Workspaces";
    button.setAttribute("aria-label", text);
    button.setAttribute("tooltiptext", text);
  }

  #onKey(event, button) {
    const all = [...this.#list.children, this.#settings];
    const at = all.indexOf(button);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    if (event.altKey && button !== this.#settings) { moveRailItem(button.velaPlace.id, to); button.focus(); return; }
    const next = all[(to + all.length) % all.length];
    for (const each of all) each.setAttribute("tabindex", each === next ? "0" : "-1");
    next.focus();
  }

  // ---------- Its menu ----------
  #menu(event, place) {
    event.preventDefault();
    event.stopPropagation();
    const xul = this.#xul;
    const { document } = this.#window;
    document.getElementById("vela-rail-menu")?.remove();
    const menu = xul("menupopup", { id: "vela-rail-menu" });
    const add = (label, run, props = {}) => {
      const item = xul("menuitem", { label, ...props });
      item.addEventListener("command", run);
      menu.append(item);
    };
    const items = railItems();
    const at = place ? items.indexOf(place.id) : -1;
    if (at >= 0) {
      add("Move up", () => moveRailItem(place.id, at - 1), at === 0 ? { disabled: "true" } : {});
      add("Move down", () => moveRailItem(place.id, at + 1), at === items.length - 1 ? { disabled: "true" } : {});
      add(`Remove ${place.short ?? place.name}`, () => setRailItems(items.filter(id => id !== place.id)));
      menu.append(xul("menuseparator"));
    }
    const flip = name => () => Services.prefs.setBoolPref("vela.rail." + name, !on(name));
    add("Expanded", flip("expanded"), { type: "checkbox", ...(on("expanded") ? { checked: "true" } : {}) });
    add("Names under icons", flip("labels"), { type: "checkbox", ...(on("labels") ? { checked: "true" } : {}), ...(on("expanded") ? { disabled: "true" } : {}) });
    add("Hide sidebar", flip("hidden"));
    menu.append(xul("menuseparator"));
    add("Customize sidebar", () => this.parts.openVela("sidebar"));
    menu.addEventListener("popuphidden", closed => { if (closed.target === menu) menu.remove(); });
    document.getElementById("mainPopupSet").append(menu);
    menu.openPopupAtScreen(event.screenX, event.screenY, true, event);
  }

  // ---------- Dragging a place to another spot ----------
  #dragging(button) {
    const { signal } = this.parts;
    button.addEventListener("pointerdown", event => {
      this.#dragged = false;
      if (event.button === 0) this.#drag = { button, from: event.clientY, moved: false, to: -1 };
    }, { signal });
    const move = event => {
      const drag = this.#drag;
      if (drag?.button !== button || (event.type !== "pointerup" && !(event.buttons & 1))) return;
      const by = event.clientY - drag.from;
      if (!drag.moved) {
        if (Math.abs(by) < 6) return;
        drag.moved = true;
        // Where everything rests, before anything is drawn elsewhere.
        drag.all = [...this.#list.children];
        drag.at = drag.all.indexOf(button);
        drag.tops = drag.all.map(each => each.getBoundingClientRect().top);
        button.setPointerCapture(event.pointerId);
        button.setAttribute("vela-dragging", "true");
      }
      const { all, at, tops } = drag;
      const step = tops.length > 1 ? tops[1] - tops[0] : 1;
      const travel = Math.max(tops[0] - tops[at], Math.min(by, tops.at(-1) - tops[at]));
      button.style.translate = `0 ${travel}px`;
      drag.to = Math.max(0, Math.min(all.length - 1, at + Math.round(travel / step)));
      all.forEach((other, index) => {
        if (other === button) return;
        const shift = index > at && index <= drag.to ? -step : index < at && index >= drag.to ? step : 0;
        other.style.translate = shift ? `0 ${shift}px` : "";
      });
    };
    button.addEventListener("pointermove", move, { signal });
    const end = event => {
      const drag = this.#drag;
      if (drag?.button !== button) return;
      if (event.type === "pointerup" && drag.moved) move(event);
      this.#drag = null;
      if (!drag.moved) return;
      button.removeAttribute("vela-dragging");
      // No glide on letting go: the places are already drawn where they will be.
      this.#list.setAttribute("vela-settling", "true");
      for (const other of this.#list.children) other.style.translate = "";
      if (event.type === "pointerup" && drag.to >= 0) moveRailItem(button.velaPlace.id, drag.to);
      this.#window.requestAnimationFrame(() => this.#list.removeAttribute("vela-settling"));
      this.#dragged = true;
    };
    for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) button.addEventListener(name, end, { signal });
  }

  #listen() {
    const { signal } = this.parts;
    const window = this.#window;
    const update = () => this.update();
    for (const name of ["SidebarShown", "SidebarFocused"]) window.addEventListener(name, update, { signal });
    // Firefox's own panels take the colors in use while they are open; Vela's do it themselves (dom.js).
    window.addEventListener("SidebarShown", () => {
      const { contentWindow: panel, contentDocument } = window.SidebarController.browser ?? {};
      if (contentDocument?.documentElement.classList.contains("sidebar-panel")) panel.addEventListener("unload", mirrorColors(window, contentDocument.documentElement), { once: true });
    }, { signal });
    const box = window.document.getElementById("sidebar-box");
    if (box) {
      const watch = new window.MutationObserver(update);
      watch.observe(box, { attributes: true, attributeFilter: ["hidden", "sidebarcommand", "checked"] });
      this.#cleanup(() => watch.disconnect());
    }
    window.addEventListener("resize", () => { this.#shape(); this.update(); }, { signal });
    for (const name of ["ZenWorkspaceChanged", "ZenWorkspacesUIUpdate", "ZenWorkspaceDataChanged"]) window.addEventListener(name, () => this.workspace(), { signal });
    this.#rail.addEventListener("contextmenu", event => this.#menu(event, null), { signal });
    this.parts.watchPref("vela.rail.", () => this.#fill());
  }
}
