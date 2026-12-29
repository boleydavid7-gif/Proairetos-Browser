/* Vela browser chrome. Loaded only in the privileged browser window (browser.xhtml), never in web content.
 *
 * Builds the parts of the design Zen does not have, around Zen's own toolbar and sidebar:
 *   - #vela-tabstrip: the tab row. It shows Firefox's real tabs (gBrowser), which stay where Zen keeps them;
 *     nothing here moves or replaces tabbrowser-tabs.
 *   - #vela-rail: Proairetos Apps and Vela's own places, in Zen's collapsed sidebar.
 *   - The grid and Vela buttons on Zen's toolbar, and the color choice (vela.theme.colors: "vela" or "system").
 * Styles: vela-chrome.css. Preferences: prefs/zen/vela.yaml.
 */
(() => {
  "use strict";

  const HOME_PAGES = new Set(["about:home", "about:newtab", "about:blank", "about:privatebrowsing"]);
  const PLACES = {
    downloads: "about:downloads",
    extensions: "about:addons",
    settings: "about:preferences",
    vela: "about:vela",
  };
  /** Favicons Firefox has already resolved; nothing else is loaded into privileged chrome. */
  const TRUSTED_ICON = /^(?:chrome:|resource:|page-icon:|cached-favicon:|moz-remote-image:|data:image\/)/i;
  const PROAIRETOS_ORIGIN = "https://proairetos.com";
  const APP_PINS_PREF = "vela.apps.pinned";
  const DEFAULT_APP_PINS = ["proairetos", "mneme", "theoria"];
  // BEGIN GENERATED APPS
  const PROAIRETOS_APPS = [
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
  const APP_BY_ID = new Map(PROAIRETOS_APPS.map(app => [app.id, app]));
  const normalizeAppSearch = text => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

  const VELA = "chrome://browser/content/vela/";
  const { VelaBridge } = ChromeUtils.importESModule(VELA + "VelaBridge.sys.mjs");
  const { VelaPages } = ChromeUtils.importESModule(VELA + "VelaPages.sys.mjs");
  const { VelaSync } = ChromeUtils.importESModule(VELA + "VelaSync.sys.mjs");
  // Before any tab loads, so an about:vela tab left open last time comes back.
  VelaPages.register();

  function webPageURL(spec) {
    if (!spec || spec.length > 8192) return null;
    const url = URL.parse(spec);
    return url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url : null;
  }

  function initialize() {
    const root = document.documentElement;
    if (root.getAttribute("windowtype") !== "navigator:browser") return;
    // Pop-ups opened without a toolbar keep Firefox's plain window.
    if (root.getAttribute("chromehidden")?.includes("toolbar")) return;
    if (document.getElementById("vela-tabstrip")) return;
    const toolbox = document.getElementById("navigator-toolbox");
    const appWrapper = document.getElementById("zen-main-app-wrapper");
    if (!toolbox || !appWrapper || !window.gBrowser) return;
    const { Services } = globalThis;
    const cleanups = [];
    window.addEventListener("unload", () => { for (const run of cleanups) run(); }, { once: true });

    const xul = (tag, props = {}) => {
      const element = document.createXULElement(tag);
      for (const [key, value] of Object.entries(props)) {
        if (key === "class") element.className = value;
        else if (key === "id") element.id = value;
        else element.setAttribute(key, value);
      }
      return element;
    };
    const button = (props, onCommand) => {
      const element = xul("toolbarbutton", { class: "vela-icon-button", ...props });
      if (props.label && !props.tooltiptext) element.setAttribute("tooltiptext", props.label);
      element.addEventListener("command", onCommand);
      return element;
    };
    const watchPref = (branch, run) => {
      const observer = { observe: () => run() };
      Services.prefs.addObserver(branch, observer);
      cleanups.push(() => Services.prefs.removeObserver(branch, observer));
    };
    const urlOf = tab => tab?.linkedBrowser?.currentURI?.spec || "";
    const isHome = tab => HOME_PAGES.has(urlOf(tab).split(/[?#]/)[0]) && !tab.hasAttribute("busy");

    root.setAttribute("vela", "true");

    /* ---------- Built-in mods (CSS only, each can be turned off in about:config) ---------- */
    const modPrefs = { "vela.mods.findbar": "vela-mod-findbar", "vela.mods.urlbar": "vela-mod-urlbar", "vela.mods.menus": "vela-mod-menus" };
    const applyMods = () => {
      for (const [pref, attribute] of Object.entries(modPrefs)) root.setAttribute(attribute, String(Services.prefs.getBoolPref(pref, true)));
    };
    applyMods();
    watchPref("vela.mods.", applyMods);

    /* ---------- Tab row ---------- */
    const strip = xul("hbox", { id: "vela-tabstrip" });
    const lead = xul("hbox", { id: "vela-tabstrip-lead" });
    const railToggle = button({ id: "vela-rail-toggle", label: "Hide sidebar" }, () => {
      Services.prefs.setBoolPref("vela.rail.hidden", !Services.prefs.getBoolPref("vela.rail.hidden", false));
    });
    lead.append(railToggle);
    const tabsBox = xul("hbox", { id: "vela-tabs", role: "tablist", "aria-label": "Tabs" });
    const newTab = button({ id: "vela-new-tab", label: "New tab", tooltiptext: "New tab (Ctrl+T)" }, () => {
      if (window.BrowserCommands?.openTab) window.BrowserCommands.openTab();
      else window.gBrowser.addTrustedTab("about:newtab");
    });
    const space = xul("hbox", { id: "vela-tabstrip-space" });
    space.addEventListener("dblclick", event => {
      if (event.target !== space) return;
      if (window.windowState === window.STATE_MAXIMIZED) window.restore(); else window.maximize();
    });
    const controls = xul("hbox", { id: "vela-window-controls" });
    controls.append(
      button({ id: "vela-minimize", label: "Minimize" }, () => window.minimize()),
      button({ id: "vela-maximize", label: "Maximize" }, () => {
        if (window.windowState === window.STATE_MAXIMIZED) window.restore(); else window.maximize();
      }),
      button({ id: "vela-close", label: "Close" }, () => {
        if (window.BrowserCommands?.tryToCloseWindow) window.BrowserCommands.tryToCloseWindow();
        else window.close();
      }),
    );
    strip.append(lead, tabsBox, newTab, space, controls);
    appWrapper.before(strip);
    cleanups.push(() => strip.remove());

    // Our caption buttons show where Firefox draws its own title bar (no window manager frame).
    const ownControls = () => {
      const custom = root.hasAttribute("customtitlebar") || root.hasAttribute("tabsintitlebar") ||
        Services.prefs.getIntPref("browser.tabs.inTitlebar", 1) !== 0;
      root.toggleAttribute("vela-own-controls", custom);
      const maximize = document.getElementById("vela-maximize");
      maximize?.setAttribute("tooltiptext", window.windowState === window.STATE_MAXIMIZED ? "Restore" : "Maximize");
    };
    ownControls();
    window.addEventListener("sizemodechange", ownControls);
    watchPref("browser.tabs.inTitlebar", ownControls);

    const items = new Map();
    const strings = { home: "Vela", byline: "by Proairet", os: "OS" };

    // A lightweight hover card: no network fetches, page activation or screenshot capture.
    const hoverPanel = xul("panel", { id: "vela-tab-hover", type: "arrow", noautofocus: "true", "aria-hidden": "true" });
    const hoverBody = xul("vbox", { class: "vela-tab-hover-body" });
    const hoverTitle = xul("label", { class: "vela-tab-hover-title", crop: "end" });
    const hoverHost = xul("label", { class: "vela-tab-hover-host", crop: "end" });
    const hoverStatus = xul("label", { class: "vela-tab-hover-status", crop: "end" });
    hoverBody.append(hoverTitle, hoverHost, hoverStatus);
    hoverPanel.append(hoverBody);
    (document.getElementById("mainPopupSet") || root).append(hoverPanel);
    let hoverTimer = 0;
    let hoveredItem = null;
    function dismissTabHover() {
      window.clearTimeout(hoverTimer);
      hoveredItem = null;
      if (hoverPanel.state === "open" || hoverPanel.state === "showing") hoverPanel.hidePopup();
    }
    function showTabHover(item, tab) {
      dismissTabHover();
      if (!Services.prefs.getBoolPref("vela.tabs.hoverPreview", true)) return;
      hoveredItem = item;
      hoverTimer = window.setTimeout(() => {
        if (hoveredItem !== item || !item.isConnected || tab.closing || tab.hidden || dragState) return;
        if (!item.matches(":hover") || !document.hasFocus()) return;
        const uri = tab.linkedBrowser?.currentURI;
        let host = "";
        // Show only the origin host, never credentials, query strings or paths.
        try { if (["http", "https"].includes(uri?.scheme)) host = uri.displayHost; } catch {}
        hoverTitle.setAttribute("value", isHome(tab) ? "Vela" : tab.label || "New tab");
        hoverHost.setAttribute("value", host || (isHome(tab) ? "Start page" : "Browser page"));
        const state = [];
        if (tab.pinned) state.push("Pinned");
        if (tab.hasAttribute("muted")) state.push("Muted");
        else if (tab.hasAttribute("soundplaying")) state.push("Playing audio");
        if (tab.hasAttribute("busy")) state.push("Loading");
        hoverStatus.setAttribute("value", state.join(" · "));
        hoverStatus.hidden = !state.length;
        hoverPanel.openPopup(item, "after_start", 0, 4);
      }, 550);
    }
    watchPref("vela.tabs.hoverPreview", () => { dismissTabHover(); scheduleTabs(); });
    window.addEventListener("blur", dismissTabHover);
    cleanups.push(() => {
      dismissTabHover();
      window.removeEventListener("blur", dismissTabHover);
      hoverPanel.remove();
    });

    function makeItem(tab) {
      const item = xul("hbox", { class: "vela-tab", role: "tab" });
      const icon = xul("image", { class: "vela-tab-icon" });
      const glyph = xul("toolbarbutton", { class: "vela-icon-button vela-tab-glyph", tabindex: "-1", "aria-hidden": "true" });
      const title = xul("hbox", { class: "vela-tab-title" });
      const label = xul("label", { class: "vela-tab-label" });
      const byline = xul("label", { class: "vela-tab-byline" });
      byline.append(document.createTextNode(strings.byline));
      const os = document.createElementNS("http://www.w3.org/1999/xhtml", "span");
      os.className = "vela-os";
      os.textContent = strings.os;
      byline.append(os);
      title.append(label, byline);
      const audio = xul("toolbarbutton", { class: "vela-icon-button vela-tab-audio", tooltiptext: "Mute tab" });
      audio.addEventListener("mousedown", event => event.stopPropagation());
      audio.addEventListener("command", event => {
        event.stopPropagation();
        if (typeof window.gBrowser.toggleMuteAudio === "function") window.gBrowser.toggleMuteAudio(tab);
      });
      const close = xul("toolbarbutton", { class: "vela-icon-button vela-tab-close", tooltiptext: "Close tab", "aria-label": "Close tab" });
      close.addEventListener("command", event => {
        event.stopPropagation();
        window.gBrowser.removeTab(tab, { animate: true });
      });
      close.addEventListener("mousedown", event => event.stopPropagation());
      item.append(icon, glyph, title, audio, close, xul("box", { class: "vela-tab-corner" }));
      item.velaParts = { icon, glyph, label, audio, close };
      item.addEventListener("pointerenter", event => { if (event.pointerType === "mouse") showTabHover(item, tab); });
      item.addEventListener("pointerleave", dismissTabHover);
      item.addEventListener("pointerdown", dismissTabHover);
      item.addEventListener("mousedown", event => {
        if (event.button === 0 && !item.hasAttribute("vela-leaving")) window.gBrowser.selectedTab = tab;
      });
      item.addEventListener("auxclick", event => {
        if (event.button === 1) { event.preventDefault(); window.gBrowser.removeTab(tab, { animate: true }); }
      });
      item.addEventListener("dblclick", event => event.stopPropagation());
      item.addEventListener("keydown", event => keyOnTab(event, tab));
      item.addEventListener("contextmenu", event => openTabMenu(event, tab));
      dragging(item, tab);
      item.setAttribute("vela-entering", "true");
      item.addEventListener("animationend", () => item.removeAttribute("vela-entering"), { once: true });
      items.set(tab, item);
      return item;
    }

    function updateItem(item, tab) {
      const { icon, glyph, label, audio, close } = item.velaParts;
      const selected = tab === window.gBrowser.selectedTab;
      const home = isHome(tab);
      item.toggleAttribute("selected", selected);
      item.setAttribute("aria-selected", String(selected));
      item.setAttribute("tabindex", selected ? "0" : "-1");
      item.toggleAttribute("vela-home", home);
      item.toggleAttribute("pinned", tab.pinned);
      item.toggleAttribute("busy", tab.hasAttribute("busy"));
      const playing = tab.hasAttribute("soundplaying");
      const muted = tab.hasAttribute("muted");
      audio.hidden = !playing && !muted;
      audio.toggleAttribute("muted", muted);
      audio.setAttribute("tooltiptext", muted ? "Unmute tab" : "Mute tab");
      audio.setAttribute("aria-label", muted ? "Unmute tab" : "Mute tab");
      item.toggleAttribute("vela-audible", playing || muted);
      const text = home ? strings.home : (tab.label || "New tab");
      if (label.getAttribute("value") !== text) label.setAttribute("value", text);
      item.setAttribute("aria-label", text);
      if (Services.prefs.getBoolPref("vela.tabs.hoverPreview", true)) item.removeAttribute("tooltiptext");
      else item.setAttribute("tooltiptext", home ? "Vela" : (tab.label || "New tab"));
      close.setAttribute("aria-label", `Close tab: ${text}`);
      close.setAttribute("tooltiptext", `Close tab: ${text}`);
      const image = tab.getAttribute("image") || "";
      const own = !home && TRUSTED_ICON.test(image);
      if (own && icon.getAttribute("src") !== image) icon.setAttribute("src", image);
      if (!own) icon.removeAttribute("src");
      // A page with no icon of its own shows a globe; the home page shows the Vela mark.
      icon.hidden = !own && !home;
      glyph.hidden = own || home;
    }

    function visibleTabs() {
      const browser = window.gBrowser;
      return Array.from(browser.visibleTabs || browser.tabs || []).filter(tab => !tab.closing && !tab.hidden);
    }

    function leave(item) {
      if (hoveredItem === item) dismissTabHover();
      if (item.hasAttribute("vela-leaving")) return;
      item.setAttribute("vela-leaving", "true");
      item.removeAttribute("selected");
      const done = () => item.remove();
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reduced) { done(); return; }
      item.addEventListener("animationend", done, { once: true });
      window.setTimeout(done, 400);
    }

    let lastSelectedItem = null;
    function renderTabs() {
      if (!tabsBox.isConnected) return;
      const tabs = visibleTabs();
      const wanted = new Set(tabs);
      for (const [tab, item] of items) {
        if (!wanted.has(tab)) { items.delete(tab); leave(item); }
      }
      let previous = null;
      for (const tab of tabs) {
        const item = items.get(tab) || makeItem(tab);
        updateItem(item, tab);
        const next = previous ? previous.nextSibling : tabsBox.firstChild;
        if (next !== item) tabsBox.insertBefore(item, next);
        previous = item;
      }
      const selected = items.get(window.gBrowser.selectedTab);
      // Background loading and audio events must not yank the strip away from the user.
      if (selected && selected !== lastSelectedItem && !dragState) selected.scrollIntoView({ block: "nearest", inline: "nearest" });
      lastSelectedItem = selected;
      updateRail();
    }

    let pending = false;
    function scheduleTabs() {
      if (pending) return;
      pending = true;
      window.requestAnimationFrame(() => { pending = false; renderTabs(); });
    }

    function keyOnTab(event, tab) {
      // Do not intercept keys meant for the mute or close controls.
      if (event.target.closest?.("toolbarbutton")) return;
      const tabs = visibleTabs();
      const index = tabs.indexOf(tab);
      if (index < 0 || !tabs.length) return;
      let target = -1;
      if (event.key === "ArrowRight") target = (index + 1) % tabs.length;
      else if (event.key === "ArrowLeft") target = (index + tabs.length - 1) % tabs.length;
      else if (event.key === "Home") target = 0;
      else if (event.key === "End") target = tabs.length - 1;
      else if (event.key === "Delete") { event.preventDefault(); window.gBrowser.removeTab(tab, { animate: true }); return; }
      if (target < 0) return;
      event.preventDefault();
      window.gBrowser.selectedTab = tabs[target];
      window.requestAnimationFrame(() => items.get(tabs[target])?.focus());
    }

    // Firefox's own tab menu (Reload, Duplicate, Pin, Move, Close others…), for the tab that was right-clicked.
    function openTabMenu(event, tab) {
      const menu = document.getElementById("tabContextMenu");
      if (!menu) return;
      event.preventDefault();
      if (window.TabContextMenu) window.TabContextMenu.contextTab = tab;
      const realTab = tab;
      const onShowing = popupEvent => {
        if (popupEvent.target !== menu) return;
        if (window.TabContextMenu) window.TabContextMenu.contextTab = realTab;
      };
      menu.addEventListener("popupshowing", onShowing, { once: true, capture: true });
      menu.openPopupAtScreen(event.screenX, event.screenY, true, event);
    }
    // The tab menu reads the tab from what was clicked; point it at the real tab.
    const tabMenu = document.getElementById("tabContextMenu");
    if (tabMenu && window.TabContextMenu?.updateContextMenu) {
      const original = window.TabContextMenu.updateContextMenu.bind(window.TabContextMenu);
      window.TabContextMenu.updateContextMenu = function (popup) {
        const trigger = popup.triggerNode?.closest?.(".vela-tab");
        if (trigger) {
          const tab = [...items].find(([, item]) => item === trigger)?.[0];
          if (tab) {
            Object.defineProperty(popup, "triggerNode", { value: tab, configurable: true });
            try { return original(popup); } finally { delete popup.triggerNode; }
          }
        }
        return original(popup);
      };
    }

    // Drag a tab sideways to move it among the others.
    tabsBox.addEventListener("wheel", event => {
      if (event.ctrlKey || event.metaKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY) || tabsBox.scrollWidth <= tabsBox.clientWidth) return;
      const scale = event.deltaMode === 1 ? 24 : event.deltaMode === 2 ? tabsBox.clientWidth : 1;
      const before = tabsBox.scrollLeft;
      tabsBox.scrollLeft += event.deltaY * scale;
      if (tabsBox.scrollLeft !== before) event.preventDefault();
    }, { passive: false });
    let dragState = null;
    function dragging(item, tab) {
      item.addEventListener("pointerdown", event => {
        if (event.button !== 0 || event.target.closest(".vela-tab-close, .vela-tab-audio")) return;
        dragState = { item, tab, startX: event.clientX, moved: false, pointer: event.pointerId };
      });
      item.addEventListener("pointermove", event => {
        if (!dragState || dragState.item !== item) return;
        const dx = event.clientX - dragState.startX;
        if (!dragState.moved && Math.abs(dx) < 6) return;
        if (!dragState.moved) { dragState.moved = true; item.setPointerCapture(dragState.pointer); item.setAttribute("vela-dragging", "true"); }
        item.style.transform = `translateX(${dx}px)`;
      });
      const finish = event => {
        if (!dragState || dragState.item !== item) return;
        const state = dragState;
        dragState = null;
        item.style.transform = "";
        item.removeAttribute("vela-dragging");
        if (!state.moved || event.type !== "pointerup" || tab.closing || tab.hidden) return;
        const others = [...tabsBox.children].filter(other => other !== item && !other.hasAttribute("vela-leaving"));
        let index = others.findIndex(other => {
          const box = other.getBoundingClientRect();
          return event.clientX < box.left + box.width / 2;
        });
        if (index < 0) index = others.length;
        const tabs = visibleTabs();
        const targetTab = tabs.filter(other => other !== tab)[index];
        if (!tabs.length || !tabs.includes(tab)) return;
        const position = targetTab ? targetTab._tPos : tabs[tabs.length - 1]._tPos + 1;
        const to = position > tab._tPos ? position - 1 : position;
        if (to === tab._tPos) return;
        try { window.gBrowser.moveTabTo(tab, { tabIndex: to }); } catch {
          try { window.gBrowser.moveTabTo(tab, to); } catch (error) { console.warn("Vela: could not move the tab", error); }
        }
      };
      item.addEventListener("pointerup", finish);
      item.addEventListener("pointercancel", finish);
      item.addEventListener("lostpointercapture", finish);
    }

    const tabEvents = ["TabOpen", "TabClose", "TabSelect", "TabMove", "TabAttrModified", "TabHide", "TabShow", "TabPinned", "TabUnpinned"];
    const container = window.gBrowser.tabContainer;
    for (const name of tabEvents) container.addEventListener(name, scheduleTabs);
    cleanups.push(() => { for (const name of tabEvents) container.removeEventListener(name, scheduleTabs); });
    const progress = { onLocationChange: () => scheduleTabs(), onStateChange: () => scheduleTabs() };
    window.gBrowser.addTabsProgressListener(progress);
    cleanups.push(() => window.gBrowser.removeTabsProgressListener(progress));
    // A tab counts as home only once it stops loading, and Firefox takes "busy" off after the last progress event
    // and fires no tab event for it: without this, Home stayed dark after going back to the start page.
    const busyWatch = new MutationObserver(scheduleTabs);
    busyWatch.observe(container, { subtree: true, attributes: true, attributeFilter: ["busy"] });
    cleanups.push(() => busyWatch.disconnect());
    // Zen's spaces show and hide tabs as one moves between them.
    window.addEventListener("ZenWorkspaceChanged", scheduleTabs);
    window.addEventListener("ZenWorkspacesUIUpdate", scheduleTabs);

    /* ---------- Rail ---------- */
    const rail = xul("vbox", { id: "vela-rail", role: "toolbar", "aria-label": "Vela", orient: "vertical" });
    const light = xul("box", { id: "vela-rail-light" });
    const workspaceButton = button({ id: "vela-rail-workspaces", class: "vela-icon-button vela-rail-button", label: "Workspaces", "aria-haspopup": "menu", "aria-expanded": "false" }, () => {
      fillWorkspaces();
      workspacePopup.openPopup(workspaceButton, "after_end", 4, 0);
    });
    const workspacePopup = xul("panel", { id: "vela-workspaces-popup", type: "arrow", role: "menu", "aria-label": "Workspaces" });
    const workspaceList = xul("vbox", { id: "vela-workspaces-list" });
    workspacePopup.append(workspaceList);
    (document.getElementById("mainPopupSet") || root).append(workspacePopup);
    cleanups.push(() => workspacePopup.remove());
    function workspaceManager() {
      try { return typeof gZenWorkspaces !== "undefined" ? gZenWorkspaces : window.gZenWorkspaces; }
      catch { return window.gZenWorkspaces || null; }
    }
    function fillWorkspaces() {
      workspaceList.replaceChildren();
      const manager = workspaceManager();
      const spaces = manager?.workspaceEnabled ? manager.getWorkspaces() : [];
      const active = manager?.activeWorkspace;
      workspaceButton.hidden = !spaces || spaces.length < 2;
      const current = spaces.find(space => space.uuid === active);
      workspaceButton.setAttribute("tooltiptext", current?.name ? `Workspace: ${current.name}` : "Workspaces");
      workspaceButton.setAttribute("aria-label", current?.name ? `Current workspace: ${current.name}` : "Workspaces");
      for (const space of spaces) {
        const item = xul("toolbarbutton", { class: "subviewbutton subviewbutton-iconic vela-workspace-item", type: "radio", name: "vela-workspace", role: "menuitemradio", label: space.name || "Workspace" });
        item.setAttribute("aria-checked", String(space.uuid === active));
        if (space.uuid === active) item.setAttribute("checked", "true");
        if (space.icon && TRUSTED_ICON.test(space.icon)) item.setAttribute("image", space.icon);
        item.addEventListener("command", () => {
          const manager = workspaceManager();
          if (manager?.getWorkspaceFromId(space.uuid)) void manager.changeWorkspaceWithID(space.uuid);
          workspacePopup.hidePopup();
        });
        workspaceList.append(item);
      }
      if (!spaces.length) {
        workspaceList.append(xul("label", { class: "vela-workspaces-empty", value: "Workspaces unavailable" }));
      }
    }
    const refreshWorkspaces = () => {
      const manager = workspaceManager();
      workspaceButton.hidden = !manager?.workspaceEnabled || manager.getWorkspaces().length < 2;
      if (!workspaceButton.hidden) fillWorkspaces();
    };
    workspacePopup.addEventListener("popupshowing", () => {
      workspaceButton.setAttribute("aria-expanded", "true");
      fillWorkspaces();
    });
    workspacePopup.addEventListener("popuphidden", () => workspaceButton.setAttribute("aria-expanded", "false"));
    window.addEventListener("ZenWorkspaceChanged", refreshWorkspaces);
    window.addEventListener("ZenWorkspacesUIUpdate", refreshWorkspaces);
    cleanups.push(() => {
      window.removeEventListener("ZenWorkspaceChanged", refreshWorkspaces);
      window.removeEventListener("ZenWorkspacesUIUpdate", refreshWorkspaces);
    });
    refreshWorkspaces();

    /* Apps use the same tabs and containers as ordinary web pages. */
    const { PrivateBrowsingUtils } = ChromeUtils.importESModule("resource://gre/modules/PrivateBrowsingUtils.sys.mjs");
    const privateWindow = PrivateBrowsingUtils.isWindowPrivate(window);
    const tabContainer = tab => Number(tab?.getAttribute("usercontextid") || 0);
    const appURL = app => new URL(app.path, PROAIRETOS_ORIGIN);
    function openApp(app) {
      const url = appURL(app);
      const userContextId = tabContainer(window.gBrowser.selectedTab);
      const other = visibleTabs().find(tab => {
        if (tabContainer(tab) !== userContextId) return false;
        const current = URL.parse(urlOf(tab));
        return current?.origin === url.origin && (current.pathname === url.pathname ||
          (url.pathname !== "/" && current.pathname.startsWith(url.pathname)));
      });
      if (other) window.gBrowser.selectedTab = other;
      else window.openWebLinkIn(url.href, "tab", { userContextId, inBackground: false });
    }

    const appsButton = button({ id: "vela-rail-apps", class: "vela-icon-button vela-rail-button", label: "Apps", "aria-haspopup": "dialog", "aria-expanded": "false", "aria-controls": "vela-apps-popup" }, () => {
      appsPopup.openPopup(appsButton, "after_end", 4, 0);
    });
    const appsPopup = xul("panel", { id: "vela-apps-popup", type: "arrow", role: "dialog", "aria-label": "Proairetos apps" });
    const appSearch = document.createElementNS("http://www.w3.org/1999/xhtml", "input");
    appSearch.id = "vela-app-search";
    appSearch.type = "search";
    appSearch.placeholder = "Search apps";
    appSearch.setAttribute("aria-label", "Search Proairetos apps");
    const appList = xul("vbox", { id: "vela-app-list" });
    const noApps = xul("label", { id: "vela-apps-empty", value: "No apps found", role: "status", hidden: "true" });
    const appPanelBody = xul("vbox", { id: "vela-apps-body" });
    appPanelBody.append(appSearch, appList, noApps);
    appsPopup.append(appPanelBody);
    (document.getElementById("mainPopupSet") || root).append(appsPopup);
    cleanups.push(() => appsPopup.remove());

    function appPins() {
      if (privateWindow) return DEFAULT_APP_PINS;
      try {
        const pins = JSON.parse(Services.prefs.getStringPref(APP_PINS_PREF, JSON.stringify(DEFAULT_APP_PINS)));
        if (Array.isArray(pins)) return [...new Set(pins.filter(id => APP_BY_ID.has(id)))];
      } catch { /* Use the starting pins if the preference cannot be read. */ }
      return DEFAULT_APP_PINS;
    }

    const appRows = new Map();
    for (const app of PROAIRETOS_APPS) {
      const row = xul("hbox", { class: "vela-app-row", align: "center" });
      const launch = button({ class: "subviewbutton vela-app-open", label: app.name, flex: "1", crop: "end", tabindex: "0" }, () => {
        appsPopup.hidePopup();
        openApp(app);
      });
      row.append(launch);
      let pin;
      if (!privateWindow) {
        pin = button({ class: "subviewbutton subviewbutton-iconic vela-app-pin", label: `Pin ${app.name}`, "aria-label": `Pin ${app.name}`, "aria-pressed": "false", tabindex: "0" }, () => {
          const pins = appPins();
          Services.prefs.setStringPref(APP_PINS_PREF, JSON.stringify(pins.includes(app.id) ? pins.filter(id => id !== app.id) : [...pins, app.id]));
          pin.focus();
        });
        row.append(pin);
      }
      appRows.set(app.id, { row, pin, search: normalizeAppSearch(`${app.name} ${app.line}`) });
      appList.append(row);
    }
    const appIds = [...PROAIRETOS_APPS].sort((first, second) => first.name.localeCompare(second.name)).map(app => app.id);
    function refreshApps() {
      const pins = appPins();
      const words = normalizeAppSearch(appSearch.value || "").trim().split(/\s+/).filter(Boolean);
      let matches = 0;
      let next = appList.firstElementChild;
      for (const id of new Set([...pins, ...appIds])) {
        const { row, pin, search } = appRows.get(id);
        if (row !== next) appList.insertBefore(row, next);
        next = row.nextElementSibling;
        row.hidden = !words.every(word => search.includes(word));
        if (!row.hidden) matches++;
        if (pin) {
          const pinned = pins.includes(id);
          pin.setAttribute("aria-pressed", String(pinned));
          pin.setAttribute("tooltiptext", `${pinned ? "Unpin" : "Pin"} ${APP_BY_ID.get(id).name}`);
        }
      }
      noApps.hidden = matches > 0;
    }
    watchPref(APP_PINS_PREF, refreshApps);
    appSearch.addEventListener("input", refreshApps);
    appSearch.addEventListener("keydown", event => {
      if (!["ArrowDown", "Enter"].includes(event.key)) return;
      const first = appList.querySelector(".vela-app-row:not([hidden]) .vela-app-open");
      if (!first) return;
      event.preventDefault();
      if (event.key === "ArrowDown") first.focus();
      else first.doCommand();
    });
    appsPopup.addEventListener("popupshowing", () => {
      appSearch.value = "";
      appList.scrollTop = 0;
      refreshApps();
      appsButton.setAttribute("aria-expanded", "true");
    });
    appsPopup.addEventListener("popupshown", () => appSearch.focus());
    appsPopup.addEventListener("popuphidden", () => appsButton.setAttribute("aria-expanded", "false"));

    /* ---------- The page menu: Capture, Mneme and ProairetOS ----------
     * What was right-clicked goes along: the selected words, else the link, else the page. The words travel in the
     * address's # part, which no server receives; in the ProairetOS session they go straight to the app. Private
     * windows have none of these: nothing leaves one for ProairetOS.
     */
    const pageMenu = document.getElementById("contentAreaContextMenu");
    const savePage = document.getElementById("context-savepage");
    if (pageMenu && savePage && !privateWindow) {
      const item = (id, run) => {
        const element = xul("menuitem", { id, hidden: "true" });
        element.addEventListener("command", run);
        return element;
      };
      const picked = () => {
        const context = typeof gContextMenu === "undefined" ? null : gContextMenu;
        if (!context?.browser) return null;
        const page = webPageURL(context.browser.currentURI?.spec);
        const title = (context.browser.contentTitle || "").trim();
        const words = context.isContentSelected ? (context.selectionInfo?.fullText || context.selectedText || "").trim() : "";
        const link = context.onLink ? webPageURL(context.linkURL) : null;
        if (words) return { what: "selection", text: words, url: page?.href || "", title };
        if (link) return { what: "link", text: "", url: link.href, title: (context.linkTextStr || "").trim() };
        // A picture, a video or a field has a menu of its own; the page is offered where Firefox offers to save it.
        return page && !context.inFrame && !savePage.hidden ? { what: "page", text: "", url: page.href, title } : null;
      };
      const send = async (address, needs) => {
        const browser = gContextMenu?.browser || window.gBrowser.selectedBrowser;
        const userContextId = tabContainer(window.gBrowser.getTabForBrowser(browser));
        if (VelaBridge.app && Services.prefs.getBoolPref("vela.proairetos.openInApp", true)) {
          const { can } = await VelaBridge.about();
          if ((!needs || can.includes(needs)) && await VelaBridge.open(address)) return;
        }
        openInVela(address, userContextId);
      };
      const toCapture = item("vela-send-to-capture", () => {
        const what = picked();
        if (what) void send(VelaBridge.captureAddress([what.text || what.title, what.url].filter(Boolean).join("\n")), "capture");
      });
      const toMneme = item("vela-save-to-mneme", async () => {
        const what = picked();
        if (!what) return;
        const page = what.what === "link" ? { title: what.title || what.url, url: what.url } : { title: what.title, url: what.url, text: what.text };
        // Older versions of ProairetOS read a shorter address and only the page's name and address.
        const address = VelaBridge.noteAddress(page);
        await send(address, what.text || address.length > 4096 ? "note-text" : null);
      });
      const linkThere = item("vela-link-in-proairetos", async () => {
        const link = webPageURL(gContextMenu?.linkURL)?.href;
        if (link && !(await VelaBridge.open(link))) openInVela(link);
      });
      const linkHere = item("vela-link-in-vela", () => {
        const link = webPageURL(gContextMenu?.linkURL)?.href;
        if (link) openInVela(link);
      });
      const pageThere = item("vela-page-in-proairetos", async () => {
        const page = webPageURL(gContextMenu?.browser?.currentURI?.spec)?.href;
        if (page && !(await VelaBridge.open(page))) say("ProairetOS didn’t open this page.");
      });
      const update = event => {
        if (event.target !== pageMenu) return;
        const what = picked();
        const name = { selection: "selection", link: "link", page: "page" }[what?.what];
        toCapture.hidden = !what || !Services.prefs.getBoolPref("vela.proairetos.capture", true);
        toMneme.hidden = !what || !Services.prefs.getBoolPref("vela.proairetos.mneme", true);
        toCapture.setAttribute("label", `Send ${name} to Capture`);
        toMneme.setAttribute("label", `Save ${name} to Mneme`);
        const inSession = Boolean(VelaBridge.app);
        const link = gContextMenu?.onLink && VelaBridge.supports(gContextMenu.linkURL);
        linkThere.hidden = linkHere.hidden = !inSession || !link;
        pageThere.hidden = !inSession || what?.what !== "page" || !VelaBridge.supports(what.url);
      };
      linkThere.setAttribute("label", "Open link in ProairetOS");
      linkHere.setAttribute("label", "Open link in Vela");
      pageThere.setAttribute("label", "Open page in ProairetOS");
      savePage.after(toCapture, toMneme, pageThere);
      (document.getElementById("context-openlinkintab") || savePage).after(linkThere, linkHere);
      pageMenu.addEventListener("popupshowing", update);
      cleanups.push(() => pageMenu.removeEventListener("popupshowing", update));
    }

    /** One line from the browser, in Firefox's own notification bar. */
    function say(text) {
      const box = window.gNotificationBox;
      if (!box || window.closed) return;
      box.getNotificationWithValue("vela-notice")?.close();
      void box.appendNotification("vela-notice", { label: text, priority: box.PRIORITY_INFO_MEDIUM });
    }

    // Moving to another place in the rail closes an open Bookmarks or History panel, so the light follows the click.
    const closeSidebar = () => {
      const controller = window.SidebarController;
      if (controller?.isOpen) controller.hide?.();
      window.setTimeout(updateRail, 0);
    };
    const openPlace = place => {
      closeSidebar();
      const url = PLACES[place];
      if (place === "settings" && window.openPreferences) { window.openPreferences(); return; }
      if (place === "extensions" && window.BrowserAddonUI?.openAddonsMgr) { window.BrowserAddonUI.openAddonsMgr(); return; }
      window.switchToTabHavingURI(url, true, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
    };
    const sidebar = id => {
      const controller = window.SidebarController;
      if (controller?.toggle) { controller.toggle(id); return; }
      window.PlacesCommandHook?.showPlacesOrganizer?.(id === "viewHistorySidebar" ? "History" : "AllBookmarks");
    };
    const railButtons = {
      home: button({ id: "vela-rail-home", class: "vela-icon-button vela-rail-button", label: "Home" }, () => {
        closeSidebar();
        const tab = window.gBrowser.selectedTab;
        // Loaded straight into this tab: openTrustedLinkIn's "current" turns into a new tab for a pinned tab.
        if (!isHome(tab)) {
          window.gBrowser.selectedBrowser.fixupAndLoadURIString("about:home", {
            triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
          });
        }
      }),
      bookmarks: button({ id: "vela-rail-bookmarks", class: "vela-icon-button vela-rail-button", label: "Bookmarks" }, () => sidebar("viewBookmarksSidebar")),
      history: button({ id: "vela-rail-history", class: "vela-icon-button vela-rail-button", label: "History" }, () => sidebar("viewHistorySidebar")),
      downloads: button({ id: "vela-rail-downloads", class: "vela-icon-button vela-rail-button", label: "Downloads" }, () => openPlace("downloads")),
      extensions: button({ id: "vela-rail-extensions", class: "vela-icon-button vela-rail-button", label: "Extensions" }, () => openPlace("extensions")),
    };
    const settings = button({ id: "vela-rail-settings", class: "vela-icon-button vela-rail-button", label: "Settings" }, () => openPlace("settings"));
    rail.append(light, workspaceButton, appsButton, ...Object.values(railButtons), xul("box", { id: "vela-rail-spacer" }), xul("box", { id: "vela-rail-separator" }), settings);
    toolbox.append(rail);
    cleanups.push(() => rail.remove());

    function currentPlace() {
      const controller = window.SidebarController;
      if (controller?.isOpen) {
        if (controller.currentID === "viewBookmarksSidebar") return "bookmarks";
        if (controller.currentID === "viewHistorySidebar") return "history";
      }
      const tab = window.gBrowser.selectedTab;
      if (isHome(tab)) return "home";
      const url = urlOf(tab).split(/[?#]/)[0];
      for (const [place, address] of Object.entries(PLACES)) if (url === address) return place;
      return null;
    }

    function updateRail() {
      const place = currentPlace();
      const all = { ...railButtons, settings };
      let lit = null;
      for (const [name, element] of Object.entries(all)) {
        const current = name === place;
        element.setAttribute("aria-current", String(current));
        if (current) lit = element;
      }
      rail.toggleAttribute("vela-lit", Boolean(lit));
      if (lit) light.style.setProperty("--vela-light-y", `${lit.offsetTop}px`);
      if (!rail.hasAttribute("vela-ready")) window.requestAnimationFrame(() => rail.setAttribute("vela-ready", "true"));
    }
    window.addEventListener("SidebarShown", updateRail);
    window.addEventListener("SidebarFocused", updateRail);
    document.getElementById("sidebar-box")?.addEventListener("command", () => window.setTimeout(updateRail, 0));
    const sidebarBox = document.getElementById("sidebar-box");
    if (sidebarBox) {
      const sidebarWatch = new MutationObserver(() => updateRail());
      sidebarWatch.observe(sidebarBox, { attributes: true, attributeFilter: ["hidden", "sidebarcommand", "checked"] });
      cleanups.push(() => sidebarWatch.disconnect());
    }
    window.addEventListener("resize", () => window.requestAnimationFrame(updateRail));

    const applyRail = () => root.toggleAttribute("vela-rail-hidden", Services.prefs.getBoolPref("vela.rail.hidden", false));
    applyRail();
    watchPref("vela.rail.hidden", () => {
      applyRail();
      railToggle.setAttribute("tooltiptext", root.hasAttribute("vela-rail-hidden") ? "Show sidebar" : "Hide sidebar");
    });

    /* ---------- Toolbar: grid and Vela buttons ---------- */
    const navBar = document.getElementById("nav-bar");
    const grid = xul("toolbarbutton", {
      id: "vela-grid-button", class: "toolbarbutton-1 chromeclass-toolbar-additional",
      label: "All tabs", tooltiptext: "All tabs", removable: "false", "aria-haspopup": "dialog",
    });
    // The grid opens every tab as a list (Firefox's own list needs a button Zen hides).
    const allTabs = xul("panel", { id: "vela-all-tabs", type: "arrow", role: "dialog", "aria-label": "All tabs" });
    const allTabsContent = xul("vbox", { id: "vela-all-tabs-content" });
    const tabSearch = xul("textbox", { id: "vela-tab-search", type: "search", placeholder: "Search tabs", "aria-label": "Search open tabs" });
    const allTabsList = xul("vbox", { id: "vela-all-tabs-list", role: "listbox" });
    const closedTabsList = xul("vbox", { id: "vela-closed-tabs-list" });
    allTabsContent.append(tabSearch, allTabsList, closedTabsList);
    allTabs.append(allTabsContent);
    (document.getElementById("mainPopupSet") || document.documentElement).append(allTabs);
    cleanups.push(() => allTabs.remove());

    function tabSearchText(tab) {
      try { return `${tab.label || ""} ${tab.linkedBrowser?.currentURI?.spec || ""}`.toLocaleLowerCase(); }
      catch { return (tab.label || "").toLocaleLowerCase(); }
    }
    function filterTabRows() {
      const query = tabSearch.value.trim().toLocaleLowerCase();
      for (const row of allTabsList.querySelectorAll(".vela-all-tabs-row")) {
        row.hidden = Boolean(query) && !row.getAttribute("data-search").includes(query);
      }
      for (const row of closedTabsList.querySelectorAll(".vela-closed-tab-row")) {
        row.hidden = Boolean(query) && !row.getAttribute("data-search").includes(query);
      }
      const openMatch = [...allTabsList.querySelectorAll(".vela-all-tabs-row")].some(row => !row.hidden);
      const closedMatch = [...closedTabsList.querySelectorAll(".vela-closed-tab-row")].some(row => !row.hidden);
      allTabsList.toggleAttribute("data-empty", Boolean(query) && !openMatch);
      closedTabsList.toggleAttribute("data-empty", Boolean(query) && !closedMatch);
    }
    tabSearch.addEventListener("input", filterTabRows);
    tabSearch.addEventListener("keydown", event => {
      if (event.key === "Enter") {
        const first = allTabsList.querySelector(".vela-all-tabs-row:not([hidden]) .vela-all-tabs-open");
        event.preventDefault();
        if (first) first.doCommand();
        else {
          const restore = closedTabsList.querySelector(".vela-closed-tab-row:not([hidden]) .vela-closed-tab-open");
          restore?.doCommand();
        }
      }
      if (event.key === "Escape") {
        if (tabSearch.value) { event.preventDefault(); event.stopPropagation(); tabSearch.value = ""; filterTabRows(); }
        else allTabs.hidePopup();
      }
    });

    function closedTabData() {
      try {
        const store = window.SessionStore || ChromeUtils.importESModule("resource:///modules/sessionstore/SessionStore.sys.mjs").SessionStore;
        const data = store.getClosedTabData(window);
        const tabs = typeof data === "string" ? JSON.parse(data) : data;
        return Array.isArray(tabs) ? tabs.slice(0, 8) : [];
      } catch (error) {
        console.warn("Vela: recently closed tabs are unavailable", error);
        return [];
      }
    }
    function fillAllTabs() {
      allTabsList.replaceChildren();
      closedTabsList.replaceChildren();
      for (const tab of visibleTabs()) {
        const row = xul("hbox", { class: "vela-all-tabs-row", align: "center" });
        const open = xul("toolbarbutton", { class: "subviewbutton subviewbutton-iconic vela-all-tabs-open", role: "option", crop: "end" });
        const home = isHome(tab);
        const image = tab.getAttribute("image") || "";
        const title = home ? strings.home : (tab.label || "New tab");
        open.setAttribute("label", title);
        open.setAttribute("image", home ? "chrome://browser/content/vela-logo.svg"
          : TRUSTED_ICON.test(image) ? image : "chrome://browser/content/vela-icons/page.svg");
        open.setAttribute("aria-selected", String(tab === window.gBrowser.selectedTab));
        if (tab === window.gBrowser.selectedTab) row.setAttribute("selected", "true");
        row.setAttribute("data-search", tabSearchText(tab));
        open.addEventListener("command", () => { window.gBrowser.selectedTab = tab; allTabs.hidePopup(); });
        const close = xul("toolbarbutton", { class: "vela-icon-button vela-all-tabs-close", tooltiptext: "Close tab" });
        close.addEventListener("command", () => {
          window.gBrowser.removeTab(tab, { animate: true });
          row.remove();
          filterTabRows();
          // SessionStore may publish the newly closed tab after the close event.
          window.setTimeout(() => { if (allTabs.state === "open") fillAllTabs(); }, 100);
          if (!allTabsList.querySelector(".vela-all-tabs-row")) allTabs.hidePopup();
        });
        row.append(open, close);
        allTabsList.append(row);
      }
      const add = xul("toolbarbutton", { class: "subviewbutton subviewbutton-iconic vela-all-tabs-new", label: "New tab",
        image: "chrome://browser/content/vela-icons/plus.svg" });
      add.addEventListener("command", () => { allTabs.hidePopup(); newTab.doCommand(); });
      allTabsList.append(xul("toolbarseparator"), add);

      const closed = closedTabData();
      closedTabsList.hidden = closed.length === 0;
      if (closed.length) {
        closedTabsList.append(xul("label", { class: "vela-all-tabs-heading", value: "Recently closed" }));
        closed.forEach(entry => {
          const entries = entry.state?.entries;
          const last = entries?.[(entry.state?.index || entries.length) - 1];
          const title = entry.title || last?.title || last?.url || "Closed tab";
          const row = xul("hbox", { class: "vela-closed-tab-row", align: "center" });
          row.setAttribute("data-search", `${title} ${last?.url || ""}`.toLocaleLowerCase());
          const restore = xul("toolbarbutton", { class: "subviewbutton vela-closed-tab-open", label: title, crop: "end" });
          restore.addEventListener("command", () => {
            try {
              const store = window.SessionStore || ChromeUtils.importESModule("resource:///modules/sessionstore/SessionStore.sys.mjs").SessionStore;
              // The closed-tab list may change while this panel is open. Resolve the current index, never restore a stale index.
              const fresh = closedTabData();
              const matches = fresh.map((candidate, index) => ({ candidate, index })).filter(({ candidate }) =>
                entry.closedId != null ? candidate.closedId === entry.closedId : JSON.stringify(candidate) === JSON.stringify(entry));
              if (matches.length !== 1) { fillAllTabs(); return; }
              store.undoCloseTab(window, matches[0].index);
              allTabs.hidePopup();
            } catch (error) { console.warn("Vela: could not restore closed tab", error); }
          });
          row.append(restore);
          closedTabsList.append(row);
        });
      }
      filterTabRows();
    }
    allTabs.addEventListener("popupshown", () => {
      tabSearch.value = "";
      filterTabRows();
      window.setTimeout(() => tabSearch.focus(), 0);
    });
    grid.addEventListener("command", () => {
      if (allTabs.state === "open" || allTabs.state === "showing") { allTabs.hidePopup(); return; }
      fillAllTabs();
      allTabs.openPopup(grid, "after_start", 0, 2);
    });
    const separator = xul("box", { id: "vela-toolbar-separator" });
    const velaButton = xul("toolbarbutton", {
      id: "vela-menu-button", class: "toolbarbutton-1 chromeclass-toolbar-additional",
      type: "menu", label: "Vela", tooltiptext: "Vela", removable: "false",
    });
    const menu = xul("menupopup", { id: "vela-menu", position: "after_end" });
    const colorsHeading = xul("menucaption", { label: "Colors" });
    const velaColors = xul("menuitem", { type: "radio", name: "vela-colors", label: "Vela colors", value: "vela" });
    const systemColors = xul("menuitem", { type: "radio", name: "vela-colors", label: "Match system colors", value: "system" });
    for (const item of [velaColors, systemColors]) {
      item.addEventListener("command", () => Services.prefs.setStringPref("vela.theme.colors", item.getAttribute("value")));
    }
    const openProairetos = xul("menuitem", { label: "Open Proairetos" });
    openProairetos.addEventListener("command", () => openApp(APP_BY_ID.get("proairetos")));
    const openSettings = xul("menuitem", { label: "Browser settings" });
    openSettings.addEventListener("command", () => openPlace("settings"));
    // A privileged browser-owned settings panel; never expose preference writes to web content.
    const appearance = xul("panel", { id: "vela-appearance", type: "arrow", role: "dialog", "aria-label": "Vela appearance" });
    const appearanceBody = xul("vbox", { class: "vela-appearance-body" });
    const heading = xul("label", { class: "vela-appearance-heading", value: "Appearance" });
    const description = xul("description", { class: "vela-appearance-description" });
    description.textContent = "Choose how Vela looks and feels.";
    appearanceBody.append(heading, description);
    const colorGroup = xul("radiogroup", { orient: "vertical", "aria-label": "Browser colors" });
    for (const [value, label] of [["vela", "Vela colors"], ["system", "Match system colors"]]) {
      colorGroup.append(xul("radio", { value, label }));
    }
    colorGroup.addEventListener("command", () => {
      if (["vela", "system"].includes(colorGroup.value)) Services.prefs.setStringPref("vela.theme.colors", colorGroup.value);
    });
    appearanceBody.append(xul("label", { class: "vela-appearance-section", value: "Colors" }), colorGroup);
    const switches = [
      ["vela.rail.hidden", "Show sidebar", false, true],
      ["vela.tabs.hoverPreview", "Tab hover previews", true, false],
      ["vela.mods.findbar", "Refined find bar", true, false],
      ["vela.mods.urlbar", "Refined address suggestions", true, false],
      ["vela.mods.menus", "Refined menus", true, false],
    ].map(([pref, label, fallback, invert]) => {
      const control = xul("checkbox", { label });
      control.addEventListener("command", () => Services.prefs.setBoolPref(pref, invert ? !control.checked : control.checked));
      return { pref, control, fallback, invert };
    });
    appearanceBody.append(xul("label", { class: "vela-appearance-section", value: "Interface" }), ...switches.map(item => item.control));
    const syncAppearance = () => {
      colorGroup.value = Services.prefs.getStringPref("vela.theme.colors", "system") === "vela" ? "vela" : "system";
      for (const { pref, control, fallback, invert } of switches) {
        const value = Services.prefs.getBoolPref(pref, fallback);
        control.checked = invert ? !value : value;
      }
    };
    const actions = xul("hbox", { class: "vela-appearance-actions", align: "center" });
    const reset = xul("button", { label: "Reset appearance" });
    reset.addEventListener("command", () => {
      Services.prefs.clearUserPref("vela.theme.colors");
      for (const { pref } of switches) Services.prefs.clearUserPref(pref);
      syncAppearance();
    });
    const done = xul("button", { label: "Done" });
    done.addEventListener("command", () => appearance.hidePopup());
    actions.append(reset, xul("spacer", { flex: "1" }), done);
    appearanceBody.append(actions);
    appearance.append(appearanceBody);
    (document.getElementById("mainPopupSet") || root).append(appearance);
    cleanups.push(() => appearance.remove());
    appearance.addEventListener("popupshowing", syncAppearance);
    watchPref("vela.", syncAppearance);
    const openVela = xul("menuitem", { id: "vela-menu-settings", label: "Vela settings" });
    openVela.addEventListener("command", () => openPlace("vela"));
    const openAppearance = xul("menuitem", { label: "Appearance" });
    openAppearance.addEventListener("command", () => {
      window.setTimeout(() => {
        if (!window.closed && appearance.isConnected) appearance.openPopup(velaButton, "after_end", 0, 4);
      }, 0);
    });
    menu.append(colorsHeading, velaColors, systemColors, xul("menuseparator"), openAppearance, openProairetos, openVela, openSettings);
    velaButton.append(menu);

    function placeToolbarButtons() {
      const target = document.getElementById("nav-bar-customization-target");
      const panelButton = document.getElementById("PanelUI-button");
      if (target && grid.nextSibling !== target) target.before(grid);
      if (panelButton && velaButton.nextSibling !== panelButton) panelButton.before(velaButton);
      if (velaButton.previousSibling !== separator) velaButton.before(separator);
    }
    placeToolbarButtons();
    // Zen rebuilds the toolbar when its layout settings change; put the buttons back where they belong.
    if (navBar) {
      const toolbarWatch = new MutationObserver(() => placeToolbarButtons());
      toolbarWatch.observe(navBar, { childList: true });
      cleanups.push(() => toolbarWatch.disconnect());
    }
    cleanups.push(() => { grid.remove(); separator.remove(); velaButton.remove(); });

    /* ---------- Address bar ---------- */
    // The open address bar is a top-layer popover; keep it on the field's own line, below Vela's tab row.
    const urlbar = document.getElementById("urlbar");
    if (urlbar) {
      const placeUrlbar = () => {
        const container = urlbar.parentNode;
        if (!container) return;
        const top = container.getBoxQuads?.({ ignoreTransforms: true, flush: false })?.[0]?.p1.y
          ?? container.getBoundingClientRect().top;
        root.style.setProperty("--vela-urlbar-top", `${Math.round(top)}px`);
      };
      const urlbarWatch = new MutationObserver(placeUrlbar);
      urlbarWatch.observe(urlbar, { attributes: true, attributeFilter: ["breakout-extend", "open", "focused"] });
      window.addEventListener("resize", placeUrlbar);
      placeUrlbar();
      cleanups.push(() => { urlbarWatch.disconnect(); window.removeEventListener("resize", placeUrlbar); });
    }

    /* ---------- Colors ---------- */
    const lamplightRoles = { page: "base", surface: "surface", raised: "raised", text: "text", accent: "accent" };
    const gtkNames = { page: "window_bg_color", surface: "view_bg_color", raised: "card_bg_color", text: "window_fg_color", accent: "accent_bg_color" };
    let paletteTimer = 0;
    let reading = false;

    // The new tab page runs in its own process and cannot read gtk.css, so the palette reaches it as a user sheet
    // for Vela's own pages only. The sheet service carries it to every content process; one sheet for all windows.
    const sheets = Cc["@mozilla.org/content/style-sheet-service;1"].getService(Ci.nsIStyleSheetService);
    function pagePalette(values) {
      // Registered sheets last only while the browser runs, so the remembered one is checked, never trusted: after a
      // restart the palette is the same and the sheet must be registered again.
      const previous = Services.prefs.getStringPref("vela.theme.page-sheet", "");
      const next = values ? pageSheet(values) : "";
      if (previous && previous !== next) {
        const old = Services.io.newURI(previous);
        if (sheets.sheetRegistered(old, sheets.USER_SHEET)) sheets.unregisterSheet(old, sheets.USER_SHEET);
      }
      if (next) {
        const uri = Services.io.newURI(next);
        if (!sheets.sheetRegistered(uri, sheets.USER_SHEET)) sheets.loadAndRegisterSheet(uri, sheets.USER_SHEET);
      }
      if (previous !== next) Services.prefs.setStringPref("vela.theme.page-sheet", next);
    }
    function pageSheet({ page, raised, text, accent }) {
      const light = luminance(page) > 0.45;
      const css = `@-moz-document url("about:home"), url("about:newtab"), url-prefix("about:home?"), url-prefix("about:newtab?") {
:root {
  color-scheme: ${light ? "light" : "dark"} !important;
  --vela-page: ${page} !important;
  --vela-card: ${raised} !important;
  --vela-card-hover: color-mix(in srgb, ${raised} 90%, ${text} 10%) !important;
  --vela-card-border: color-mix(in srgb, ${text} 11%, transparent) !important;
  --vela-ink: ${text} !important;
  --vela-ink-muted: color-mix(in srgb, ${text} 66%, ${page}) !important;
  --vela-gold: ${accent} !important;
  --vela-gold-soft: color-mix(in srgb, ${accent} 20%, transparent) !important;
  --vela-glow-warm: color-mix(in srgb, ${accent} ${light ? 16 : 18}%, transparent) !important;
  --vela-glow-cool: color-mix(in srgb, ${text} 5%, transparent) !important;
  --vela-mark-back-1: color-mix(in oklab, ${accent} 72%, black) !important;
  --vela-mark-back-2: color-mix(in oklab, ${accent} 40%, black) !important;
  --vela-mark-sail-1: color-mix(in oklab, ${accent} 52%, white) !important;
  --vela-mark-sail-2: ${accent} !important;
  --vela-mark-sail-3: color-mix(in oklab, ${accent} 82%, black) !important;
  --vela-mark-flame-1: color-mix(in oklab, ${accent} 8%, white) !important;
  --vela-mark-flame-2: color-mix(in oklab, ${accent} 45%, white) !important;
}
}`;
      return "data:text/css;charset=utf-8," + encodeURIComponent(css);
    }
    function luminance(hex) {
      const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }

    function clearPalette() {
      root.removeAttribute("vela-desktop-palette");
      for (const role of Object.values(lamplightRoles)) root.style.removeProperty("--lamplight-" + role);
      pagePalette(null);
    }

    // The ProairetOS session writes its Lamplight colors into GTK's user stylesheet; read them when present.
    async function readDesktopPalette() {
      if (reading || window.closed) return;
      reading = true;
      try {
        // The home folder comes from the directory service (PathUtils has no home folder in this Firefox).
        const home = Services.dirsvc.get("Home", Ci.nsIFile).path;
        const config = Services.env.get("XDG_CONFIG_HOME") || PathUtils.join(home, ".config");
        const file = PathUtils.join(config, "gtk-3.0", "gtk.css");
        if (!(await IOUtils.exists(file))) { clearPalette(); return; }
        const info = await IOUtils.stat(file);
        if (info.size > 262144) { clearPalette(); return; }
        const css = await IOUtils.readUTF8(file);
        const block = css.match(/\/\* proairetos-session begin:[^]*?\*\/([^]*?)\/\* proairetos-session end \*\//)?.[1];
        if (!block) { clearPalette(); return; }
        const values = {};
        for (const [role, name] of Object.entries(gtkNames)) {
          const match = block.match(new RegExp("@define-color\\s+" + name + "\\s+(#[0-9a-fA-F]{6});"));
          if (!match) { clearPalette(); return; }
          values[role] = match[1];
        }
        for (const [role, color] of Object.entries(values)) root.style.setProperty("--lamplight-" + lamplightRoles[role], color);
        root.setAttribute("vela-desktop-palette", "true");
        pagePalette(values);
      } catch (error) {
        clearPalette();
        console.warn("Vela: could not read the ProairetOS palette", error);
      } finally {
        reading = false;
      }
    }

    function applyColors() {
      const mode = Services.prefs.getStringPref("vela.theme.colors", "system") === "vela" ? "vela" : "system";
      root.setAttribute("vela-colors", mode);
      velaColors.setAttribute("checked", String(mode === "vela"));
      systemColors.setAttribute("checked", String(mode === "system"));
      window.clearInterval(paletteTimer);
      if (mode === "system") {
        readDesktopPalette();
        paletteTimer = window.setInterval(readDesktopPalette, 3000);
      } else {
        clearPalette();
      }
    }
    applyColors();
    watchPref("vela.theme.colors", applyColors);
    cleanups.push(() => window.clearInterval(paletteTimer));

    /* ---------- Proairetos's own pages and sync ----------
     * proairetos.com's pages go to ProairetOS (VelaBridge.watchPages); a tab made here stays in Vela.
     */
    function openInVela(spec, userContextId = tabContainer(window.gBrowser.selectedTab)) {
      const tab = window.gBrowser.addTab(spec, { userContextId, inBackground: false, triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({ userContextId }) });
      VelaBridge.keepHere(tab.linkedBrowser);
      window.gBrowser.selectedTab = tab;
    }
    if (!privateWindow) {
      VelaBridge.watchPages();
      VelaSync.start();
      const { tabContainer: realTabs } = window.gBrowser;
      const tabsMoved = () => VelaSync.tabsChanged();
      for (const name of ["TabOpen", "TabClose", "TabAttrModified", "TabMove"]) realTabs.addEventListener(name, tabsMoved);
      cleanups.push(() => { for (const name of ["TabOpen", "TabClose", "TabAttrModified", "TabMove"]) realTabs.removeEventListener(name, tabsMoved); });
    }

    renderTabs();
    root.setAttribute("vela-ready", "true");
  }

  if (document.readyState === "complete") initialize();
  else window.addEventListener("load", initialize, { once: true });
})();
