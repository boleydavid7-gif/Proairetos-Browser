/* Vela's window. Loaded only in the privileged browser window (browser.xhtml), never in web content.
 *
 * Builds the parts Zen does not have around Zen's own toolbar and sidebar:
 *   - #vela-tabstrip: the tab row. It shows Firefox's real tabs (gBrowser), which stay where Zen keeps them;
 *     nothing here moves or replaces tabbrowser-tabs.
 *   - The toolbar's own buttons: browsing spaces, downloads, the ProairetOS Hub, Capture in the address bar and the Vela
 *     button. What they open is one flyout (VelaFlyout.sys.mjs); bookmarks and history are Firefox's own sidebar.
 *   - The page menu's Capture and Mneme.
 * Styles: vela-chrome.css on the design system, vela/tokens.css. Settings: about:preferences and prefs/zen/vela.yaml.
 */
(() => {
  "use strict";

  const HOME_PAGES = new Set(["about:home", "about:newtab", "about:blank", "about:privatebrowsing"]);
  /** Favicons Firefox has already resolved; nothing else is loaded into privileged chrome. */
  const TRUSTED_ICON = /^(?:chrome:|resource:|page-icon:|cached-favicon:|moz-remote-image:|data:image\/)/i;
  const VELA = "chrome://browser/content/vela/";
  const { VelaBridge } = ChromeUtils.importESModule(VELA + "VelaBridge.sys.mjs");
  const { VelaPages } = ChromeUtils.importESModule(VELA + "VelaPages.sys.mjs");
  const { VelaSync } = ChromeUtils.importESModule(VELA + "VelaSync.sys.mjs");
  const { VelaFlyout } = ChromeUtils.importESModule(VELA + "VelaFlyout.sys.mjs");
  const { VelaHome } = ChromeUtils.importESModule(VELA + "VelaHome.sys.mjs");
  const { VelaHandoff, SEND } = ChromeUtils.importESModule(VELA + "VelaHandoff.sys.mjs");
  const { VelaSpaces, spaceLetters } = ChromeUtils.importESModule(VELA + "VelaSpaces.sys.mjs");
  const { VelaHub } = ChromeUtils.importESModule(VELA + "VelaHub.sys.mjs");
  const { VelaSplit } = ChromeUtils.importESModule(VELA + "VelaSplit.sys.mjs");
  const { VelaSleep } = ChromeUtils.importESModule(VELA + "VelaSleep.sys.mjs");
  const { VelaResults } = ChromeUtils.importESModule(VELA + "VelaResults.sys.mjs");
  const { VelaReading } = ChromeUtils.importESModule(VELA + "VelaReading.sys.mjs");
  const { VelaSite, siteOf } = ChromeUtils.importESModule(VELA + "VelaSite.sys.mjs");
  const { VelaKeys, OWN: OWN_KEYS } = ChromeUtils.importESModule(VELA + "VelaKeys.sys.mjs");
  const { VelaFirst } = ChromeUtils.importESModule(VELA + "VelaFirst.sys.mjs");
  const { PageThumbs } = ChromeUtils.importESModule("resource://gre/modules/PageThumbs.sys.mjs");
  const { VelaPalette, mirrorColors } = ChromeUtils.importESModule(VELA + "VelaPalette.sys.mjs");
  // Before any tab loads, so an about:vela tab left open last time comes back.
  VelaPages.register();
  VelaHome.register();
  VelaSleep.start();
  VelaReading.start();
  VelaResults.start();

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
    // An installed website's own window has none of what follows.
    if (root.hasAttribute("taskbartab")) {
      ChromeUtils.importESModule(VELA + "VelaSites.sys.mjs").VelaSites.dress(window);
      const stop = VelaPalette.follow(window);
      window.addEventListener("unload", stop, { once: true });
      return;
    }
    if (document.getElementById("vela-tabstrip")) return;
    const toolbox = document.getElementById("navigator-toolbox");
    const appWrapper = document.getElementById("zen-main-app-wrapper");
    if (!toolbox || !appWrapper || !window.gBrowser) return;
    const { Services } = globalThis;
    const cleanups = [];
    // Every listener here takes this signal, so nothing of a closed window is kept.
    const closing = new AbortController();
    const { signal } = closing;
    window.addEventListener("unload", () => { closing.abort(); for (const run of cleanups) run(); }, { once: true });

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
    // Browsing spaces are Zen's workspaces; the one in use stands on the button by its icon or first letter.
    const spacesButton = button({ id: "vela-spaces-button", label: "Browsing spaces" }, () => show("spaces"));
    spacesButton.append(Object.assign(document.createElementNS("http://www.w3.org/1999/xhtml", "span"), { className: "vela-space-mark" }));
    lead.append(spacesButton);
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
    const allTabsButton = button({ id: "vela-all-tabs-button", label: "All tabs", "aria-haspopup": "dialog" }, () => {
      if (allTabs.state === "open" || allTabs.state === "showing") { allTabs.hidePopup(); return; }
      fillAllTabs();
      allTabs.openPopup(allTabsButton, "after_end", 0, 4);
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
    strip.append(lead, tabsBox, newTab, space, allTabsButton, controls);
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
    window.addEventListener("sizemodechange", ownControls, { signal });
    watchPref("browser.tabs.inTitlebar", ownControls);

    const items = new Map();
    const HOME_NAME = "Vela";

    // Pointing at a tab: its name, address and state, with a small picture of the page as it stands. The picture is drawn from
    // the loaded page, kept in this window's memory only, and never made in a private window.
    const windowIsPrivate = root.hasAttribute("privatebrowsingmode");
    const pictures = new Map();
    const PICTURES_KEPT = 24;
    const canPicture = tab => !windowIsPrivate && Services.prefs.getBoolPref("vela.tabs.hoverPicture", true) && !tab.selected && /^https?:/.test(urlOf(tab));
    /** The page's picture into the card: the last one at once, then as the page is now. */
    async function drawPicture(tab) {
      const page = urlOf(tab), kept = pictures.get(tab);
      const place = canvas => { if (hoverPicture.firstChild !== canvas) hoverPicture.replaceChildren(canvas); hoverPicture.hidden = false; };
      hoverPicture.hidden = true;
      if (!canPicture(tab)) return;
      if (kept?.page === page) place(kept.canvas);
      if (!tab.linkedPanel || tab.hasAttribute("busy")) return;
      const canvas = document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
      canvas.width = 520;
      canvas.height = 292;
      let drawn = false;
      try { drawn = await PageThumbs.captureTabPreviewThumbnail(tab.linkedBrowser, canvas) !== false; } catch { /* The page went away while it was drawn. */ }
      if (!drawn || tab.closing || urlOf(tab) !== page) return;
      pictures.delete(tab);
      pictures.set(tab, { page, canvas });
      if (pictures.size > PICTURES_KEPT) pictures.delete(pictures.keys().next().value);
      if (hoveredItem && hoveredItem === items.get(tab)) place(canvas);
    }
    const hoverPanel = xul("panel", { id: "vela-tab-hover", type: "arrow", noautohide: "true", noautofocus: "true", "aria-hidden": "true" });
    const hoverBody = xul("vbox", { class: "vela-tab-hover-body" });
    const hoverTitle = xul("label", { class: "vela-tab-hover-title", crop: "end" });
    const hoverHost = xul("label", { class: "vela-tab-hover-host", crop: "end" });
    const hoverStatus = xul("label", { class: "vela-tab-hover-status", crop: "end" });
    const hoverPicture = xul("hbox", { class: "vela-tab-hover-picture", hidden: "true" });
    hoverBody.append(hoverPicture, hoverTitle, hoverHost, hoverStatus);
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
        if (tab.userContextId) state.push(ContextualIdentityService.getUserContextLabel(tab.userContextId));
        if (tab.pinned) state.push("Pinned");
        if (tab.hasAttribute("muted")) state.push("Muted");
        else if (tab.hasAttribute("soundplaying")) state.push("Playing audio");
        if (tab.hasAttribute("busy")) state.push("Loading");
        if (tab.hasAttribute("pending")) state.push("Sleeping");
        void drawPicture(tab);
        hoverStatus.setAttribute("value", state.join(" · "));
        hoverStatus.hidden = !state.length;
        hoverPanel.openPopup(item, "after_start", 0, 4);
      }, 550);
    }
    watchPref("vela.tabs.hoverPreview", () => { dismissTabHover(); scheduleTabs(); });
    window.addEventListener("blur", dismissTabHover, { signal });
    cleanups.push(() => { dismissTabHover(); pictures.clear(); hoverPanel.remove(); });

    function makeItem(tab) {
      const item = xul("hbox", { class: "vela-tab", role: "tab" });
      const icon = xul("image", { class: "vela-tab-icon" });
      const glyph = xul("toolbarbutton", { class: "vela-icon-button vela-tab-glyph", tabindex: "-1", "aria-hidden": "true" });
      const title = xul("hbox", { class: "vela-tab-title" });
      const label = xul("label", { class: "vela-tab-label" });
      title.append(label);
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
      item.append(icon, glyph, title, audio, close, xul("box", { class: "vela-tab-corner vela-tab-corner--start" }), xul("box", { class: "vela-tab-corner vela-tab-corner--end" }));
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
      item.toggleAttribute("vela-asleep", tab.hasAttribute("pending") && !selected);
      // A container's tab carries its color, by Firefox's own class for it, and its name in what is read out.
      const container = tab.userContextId ? ContextualIdentityService.getPublicIdentityFromId(tab.userContextId) : null;
      const color = container && /^[a-z]+$/.test(container.color) ? `identity-color-${container.color}` : "";
      for (const name of [...item.classList]) if (name.startsWith("identity-color-") && name !== color) item.classList.remove(name);
      if (color) item.classList.add(color);
      item.toggleAttribute("vela-container", Boolean(color));
      const playing = tab.hasAttribute("soundplaying");
      const muted = tab.hasAttribute("muted");
      audio.hidden = !playing && !muted;
      audio.toggleAttribute("muted", muted);
      audio.setAttribute("tooltiptext", muted ? "Unmute tab" : "Mute tab");
      audio.setAttribute("aria-label", muted ? "Unmute tab" : "Mute tab");
      item.toggleAttribute("vela-audible", playing || muted);
      const text = home ? HOME_NAME : (tab.label || "New tab");
      if (label.getAttribute("value") !== text) label.setAttribute("value", text);
      item.setAttribute("aria-label", container ? `${text}, ${ContextualIdentityService.getUserContextLabel(tab.userContextId)}` : text);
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
      const groups = groupsShown(tabs);
      for (const [tab, item] of items) {
        if (!wanted.has(tab)) { items.delete(tab); if (tab.closing) pictures.delete(tab); leave(item); }
      }
      let previous = null;
      const put = chip => {
        const next = previous ? previous.nextSibling : tabsBox.firstChild;
        if (next !== chip) tabsBox.insertBefore(chip, next);
        previous = chip;
      };
      for (const tab of tabs) {
        for (const chip of groups.get(tab) ?? []) put(chip);
        const item = items.get(tab) || makeItem(tab);
        updateItem(item, tab);
        const next = previous ? previous.nextSibling : tabsBox.firstChild;
        if (next !== item) tabsBox.insertBefore(item, next);
        previous = item;
        item.toggleAttribute("vela-grouped", Boolean(tab.group));
        item.style.setProperty("--vela-group", !tab.group ? "" : tab.group.hasAttribute("split-view-group") ? "var(--vela-accent)" : groupColor(tab.group));
      }
      for (const chip of groups.get(null) ?? []) put(chip);
      splitButton.toggleAttribute("vela-on", Boolean(split.of(window.gBrowser.selectedTab)));
      const selected = items.get(window.gBrowser.selectedTab);
      // Background loading and audio events must not yank the strip away from the user.
      if (selected && selected !== lastSelectedItem && !dragState) selected.scrollIntoView({ block: "nearest", inline: "nearest" });
      lastSelectedItem = selected;
    }

    // A narrower window keeps the selected tab in sight.
    window.addEventListener("resize", () => { if (!dragState) lastSelectedItem?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, { signal });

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
      if (tabs[target] === tab) return;
      window.gBrowser.selectedTab = tabs[target];
      // The switch hands the keyboard to the page once it is done; here it stays in the row, as in any row of tabs.
      const stay = () => items.get(window.gBrowser.selectedTab)?.focus();
      stay();
      window.addEventListener("TabSwitchDone", () => window.requestAnimationFrame(stay), { once: true, signal });
    }

    /* ---------- Split view (VelaSplit.sys.mjs) ---------- */
    const split = new VelaSplit(window, { xul, tabs: visibleTabs, isHome, icon: tab => { const image = tab.getAttribute("image") || ""; return TRUSTED_ICON.test(image) ? image : ""; } });
    const splitButton = xul("toolbarbutton", { id: "vela-split-button", class: "toolbarbutton-1 chromeclass-toolbar-additional", type: "menu", label: "Split view", tooltiptext: "Split view", removable: "false" });
    splitButton.append(split.menu);
    const showSplitButton = () => { splitButton.hidden = !Services.prefs.getBoolPref("vela.tabs.splitButton", true); };
    showSplitButton();
    watchPref("vela.tabs.splitButton", showSplitButton);
    cleanups.push(() => { split.putAway(); splitButton.remove(); });

    /* ---------- Tab groups ----------
     * Firefox's own groups, drawn in this row: a group's name before its first tab, in the group's color. A press folds the
     * group; its tabs, name and color come back with the session. Firefox's editor hangs from Zen's hidden row, so naming
     * happens here.
     */
    const chips = new Map();
    const GROUP_COLORS = { blue: "#4f8fe0", purple: "#9a72d8", cyan: "#2fa8b5", orange: "#e08a3c", yellow: "#d1a92c", pink: "#d6699f", green: "#4fa467", gray: "#8b8f97", red: "#d9615c" };
    const groupColor = group => GROUP_COLORS[group.color] ?? "var(--vela-accent)";
    /** The chips to put before each tab (null: at the end), by where the groups stand among the tabs in view. */
    function groupsShown(tabs) {
      const found = new Map();
      const mine = (window.gBrowser.tabGroups ?? []).filter(group => !group.hidden && group.tabs.length && (tabs.some(tab => tab.group === group)
        || (group.collapsed && !group.tabs[0].hidden && group.tabs[0].getAttribute("zen-workspace-id") === (window.gZenWorkspaces?.activeWorkspace ?? group.tabs[0].getAttribute("zen-workspace-id")))));
      for (const [group, chip] of chips) if (!mine.includes(group)) { chip.remove(); chips.delete(group); }
      for (const group of mine) {
        const first = tabs.find(tab => tab.group === group) ?? tabs.find(tab => !tab.pinned && tab._tPos > group.tabs.at(-1)._tPos) ?? null;
        found.set(first, [...(found.get(first) ?? []), groupChip(group)]);
      }
      return found;
    }
    function groupChip(group) {
      let chip = chips.get(group);
      if (!chip) {
        chip = xul("hbox", { class: "vela-group", role: "button", tabindex: "-1" });
        // A split view is a group of its own to Firefox: its mark opens the split view's menu.
        if (group.hasAttribute("split-view-group")) {
          chip.classList.add("vela-group--split");
          chip.append(xul("image", { class: "vela-group-icon" }));
          for (const [name, text] of [["aria-label", "Split view"], ["tooltiptext", "Split view"], ["aria-haspopup", "menu"]]) chip.setAttribute(name, text);
          const open = event => {
            if (event.type === "keydown" && event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            if (!group.tabs.includes(window.gBrowser.selectedTab)) window.gBrowser.selectedTab = group.tabs[0];
            split.menu.openPopup(chip, "after_start", 0, 4);
          };
          for (const name of ["click", "contextmenu", "keydown"]) chip.addEventListener(name, open);
          chips.set(group, chip);
          return chip;
        }
        chip.append(xul("label", { class: "vela-group-name" }));
        const fold = () => { group.collapsed = !group.collapsed; scheduleTabs(); };
        chip.addEventListener("click", event => { if (event.button === 0 && !event.target.closest("input")) fold(); });
        chip.addEventListener("keydown", event => { if (event.target === chip && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); fold(); } });
        chip.addEventListener("contextmenu", event => { event.preventDefault(); groupMenu.group = group; groupMenu.openPopupAtScreen(event.screenX, event.screenY, true, event); });
        chips.set(group, chip);
      }
      if (chip.classList.contains("vela-group--split")) return chip;
      const count = group.tabs.length;
      chip.style.setProperty("--vela-group", groupColor(group));
      chip.firstChild.setAttribute("value", (group.label || "Group") + (group.collapsed ? ` ${count}` : ""));
      chip.setAttribute("aria-expanded", String(!group.collapsed));
      const text = `${group.label || "Tab group"}, ${count === 1 ? "1 tab" : `${count} tabs`}`;
      chip.setAttribute("aria-label", text);
      chip.setAttribute("tooltiptext", text);
      return chip;
    }
    function nameGroup(group) {
      renderTabs();
      const chip = chips.get(group);
      if (!chip || chip.querySelector("input")) return;
      const field = document.createElementNS("http://www.w3.org/1999/xhtml", "input");
      Object.assign(field, { value: group.label ?? "", maxLength: 60, className: "vela-group-field" });
      field.setAttribute("aria-label", "Group name");
      const done = keep => { if (!field.isConnected) return; const { value } = field; field.remove(); chip.firstChild.hidden = false; if (keep) group.label = value.trim(); scheduleTabs(); };
      field.addEventListener("keydown", event => { event.stopPropagation(); if (event.key === "Enter") done(true); if (event.key === "Escape") done(false); });
      field.addEventListener("blur", () => done(true));
      chip.firstChild.hidden = true;
      chip.append(field);
      field.focus();
      field.select();
    }
    const groupMenu = xul("menupopup", { id: "vela-group-menu" });
    for (const [label, run] of [
      ["Rename", group => window.setTimeout(() => nameGroup(group), 0)],
      ["New tab in group", group => { const tab = window.gBrowser.addTrustedTab("about:newtab"); group.addTabs([tab]); window.gBrowser.selectedTab = tab; }],
      ["Ungroup", group => group.ungroupTabs()],
      ["Close group", group => void window.gBrowser.removeTabGroup(group)],
    ]) {
      const item = xul("menuitem", { label });
      item.addEventListener("command", () => { run(groupMenu.group); scheduleTabs(); });
      groupMenu.append(item);
    }
    document.getElementById("mainPopupSet").append(groupMenu);
    cleanups.push(() => groupMenu.remove());
    if (window.gBrowser.tabGroupMenu) window.gBrowser.tabGroupMenu.openCreateModal = window.gBrowser.tabGroupMenu.openEditModal = group => nameGroup(group);
    for (const name of ["TabGroupCreate", "TabGroupRemoved", "TabGroupUpdate", "TabGroupCollapse", "TabGroupExpand", "TabGrouped", "TabUngrouped", "TabGroupMoved"]) window.addEventListener(name, () => scheduleTabs(), { signal });

    // Firefox's own tab menu (Reload, Duplicate, Pin, Move, Close others…), for the tab that was right-clicked.
    function openTabMenu(event, tab) {
      const menu = document.getElementById("tabContextMenu");
      if (!menu) return;
      event.preventDefault();
      // The menu's names arrive with its first use; Firefox asks for them from its own tabs only.
      window.gBrowser.translateTabContextMenu?.();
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

    // Drag a tab sideways to move it among the others, or down onto the page to stand beside the one shown there.
    tabsBox.addEventListener("wheel", event => {
      if (event.ctrlKey || event.metaKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY) || tabsBox.scrollWidth <= tabsBox.clientWidth) return;
      const scale = event.deltaMode === 1 ? 24 : event.deltaMode === 2 ? tabsBox.clientWidth : 1;
      const before = tabsBox.scrollLeft;
      tabsBox.scrollLeft += event.deltaY * scale;
      if (tabsBox.scrollLeft !== before) event.preventDefault();
    }, { passive: false });
    let dragState = null;
    /** Away from the page again: the tab is only being moved among the others. */
    function letGo(tab) {
      dragState.side = null;
      dragState.item.removeAttribute("vela-held");
      split.putAway();
      if (!tab.closing) window.gBrowser.selectedTab = tab;
    }
    window.addEventListener("keydown", event => {
      if (event.key !== "Escape" || !dragState?.side) return;
      event.preventDefault();
      dragState.item.releasePointerCapture(dragState.pointer);
    }, { capture: true, signal });
    function dragging(item, tab) {
      item.addEventListener("pointerdown", event => {
        if (event.button !== 0 || event.target.closest(".vela-tab-close, .vela-tab-audio")) return;
        // The page to split is the one in view before the press, which has not selected this tab yet; for the tab in view, the one looked at before it.
        const { selectedTab } = window.gBrowser;
        const partner = selectedTab !== tab ? selectedTab : visibleTabs().filter(each => each !== tab).sort((a, b) => b.lastAccessed - a.lastAccessed)[0] ?? null;
        dragState = { item, tab, partner, side: null, startX: event.clientX, startY: event.clientY, moved: false, pointer: event.pointerId };
        // From the press on: a quick hand is off the row before the first move.
        item.setPointerCapture(event.pointerId);
      });
      const move = event => {
        if (!dragState || dragState.item !== item) return;
        const dx = event.clientX - dragState.startX;
        if (!dragState.moved && Math.hypot(dx, event.clientY - dragState.startY) < 6) return;
        if (!dragState.moved) {
          // Where every tab rests, before any is drawn elsewhere. Pinned tabs stay among the pinned.
          const all = [...tabsBox.querySelectorAll(":scope > .vela-tab")].filter(other => !other.hasAttribute("vela-leaving") && other.hasAttribute("pinned") === item.hasAttribute("pinned"));
          Object.assign(dragState, { moved: true, all, at: all.indexOf(item), boxes: all.map(other => other.getBoundingClientRect()), to: all.indexOf(item) });
          item.setAttribute("vela-dragging", "true");
          tabsBox.setAttribute("vela-moving", "true");
        }
        const { all, at, boxes } = dragState;
        const own = boxes[at];
        const side = event.type === "pointermove" || dragState.side ? split.side(event, tab, dragState.partner) : null;
        if (side) {
          if (!dragState.side) {
            for (const other of all) other.style.translate = "";
            item.setAttribute("vela-held", "true");
            window.gBrowser.selectedTab = dragState.partner;
          }
          Object.assign(dragState, { side, to: at });
          split.offer(event, tab, side);
          return;
        }
        if (dragState.side) letGo(tab);
        const travel = Math.max(boxes[0].left - own.left, Math.min(dx, boxes.at(-1).right - own.right));
        item.style.translate = `${travel}px`;
        const middle = own.left + travel + own.width / 2;
        dragState.to = all.filter((other, index) => {
          const center = boxes[index].left + boxes[index].width / 2;
          // At either end of the row the middles meet, since no tab is drawn past it.
          return index !== at && (index > at ? center <= middle + 0.5 : center < middle - 0.5);
        }).length;
        all.forEach((other, index) => {
          if (index === at) return;
          const shift = index > at && index <= dragState.to ? -own.width : index < at && index >= dragState.to ? own.width : 0;
          other.style.translate = shift ? `${shift}px` : "";
        });
      };
      item.addEventListener("pointermove", move);
      const finish = event => {
        if (!dragState || dragState.item !== item) return;
        // A quick hand lets go further on than the last move that was told.
        if (event.type === "pointerup" && dragState.moved) move(event);
        const state = dragState;
        const { side } = state;
        if (side) letGo(tab);
        dragState = null;
        if (!state.moved) return;
        // No glide on letting go: every tab is already drawn where it will be.
        tabsBox.removeAttribute("vela-moving");
        for (const other of state.all) other.style.translate = "";
        item.removeAttribute("vela-dragging");
        if (side && event.type === "pointerup" && !tab.closing && !state.partner.closing) { split.beside(state.partner, tab, side); scheduleTabs(); return; }
        if (event.type !== "pointerup" || state.to === state.at || tab.closing || tab.hidden) return;
        const tabOf = element => [...items].find(([, each]) => each === element)?.[0];
        const other = tabOf(state.all[state.to]);
        if (!other || other.closing) return;
        window.gBrowser.moveTabTo(tab, { tabIndex: other.index });
        renderTabs();
      };
      item.addEventListener("pointerup", finish);
      item.addEventListener("pointercancel", finish);
      item.addEventListener("lostpointercapture", finish);
    }

    const tabEvents = ["TabOpen", "TabClose", "TabSelect", "TabMove", "TabAttrModified", "TabHide", "TabShow", "TabPinned", "TabUnpinned"];
    const container = window.gBrowser.tabContainer;
    for (const name of tabEvents) container.addEventListener(name, scheduleTabs, { signal });
    const progress = { onLocationChange: () => scheduleTabs(), onStateChange: () => scheduleTabs() };
    window.gBrowser.addTabsProgressListener(progress);
    cleanups.push(() => window.gBrowser.removeTabsProgressListener(progress));
    // A tab counts as home only once it stops loading, and Firefox takes "busy" off after the last progress event
    // and fires no tab event for it: without this, Home stayed dark after going back to the start page.
    // Nor for "pending": a tab that goes to sleep, or wakes.
    const busyWatch = new MutationObserver(scheduleTabs);
    busyWatch.observe(container, { subtree: true, attributes: true, attributeFilter: ["busy", "pending"] });
    cleanups.push(() => busyWatch.disconnect());
    // Zen's spaces show and hide tabs as one moves between them.
    for (const name of ["ZenWorkspacesUIUpdate"]) window.addEventListener(name, scheduleTabs, { signal });

    /* ---------- Vela's own places ---------- */
    const { PrivateBrowsingUtils } = ChromeUtils.importESModule("resource://gre/modules/PrivateBrowsingUtils.sys.mjs");
    const privateWindow = PrivateBrowsingUtils.isWindowPrivate(window);
    const tabContainer = tab => Number(tab?.getAttribute("usercontextid") || 0);
    function openVela(section = "") {
      if (section !== "welcome" && !section.startsWith("read/")) return window.openPreferences(VelaPages.preference(section));
      return window.switchToTabHavingURI("about:vela#" + section, true, {
        triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(), ignoreFragment: "whenComparingAndReplace",
      });
    }
    // The sidebar's places had settings of their own until Vela had none (December 2026).
    for (const name of [...Services.prefs.getChildList("vela.rail."), ...Services.prefs.getChildList("vela.apps.")]) Services.prefs.clearUserPref(name);
    // Zen's own layouts: "Only Sidebar" leaves Vela's window with no address field, and the settings page once offered it.
    const oneLayout = () => {
      for (const name of ["zen.view.use-single-toolbar", "zen.view.sidebar-expanded", "zen.view.show-newtab-button-top"]) Services.prefs.clearUserPref(name);
    };
    oneLayout();
    watchPref("zen.view.", oneLayout);
    // Firefox's own panels, opened when asked for, take the colors in use.
    window.addEventListener("SidebarShown", () => {
      const { contentWindow: panel, contentDocument } = window.SidebarController.browser ?? {};
      if (contentDocument?.documentElement.classList.contains("sidebar-panel")) panel.addEventListener("unload", mirrorColors(window, contentDocument.documentElement), { once: true });
    }, { signal });

    /* ---------- The flyout (VelaFlyout.sys.mjs) ---------- */
    const flyout = new VelaFlyout(window, { xul, cleanup: run => cleanups.push(run) });
    const NAMES = { install: "Install website", spaces: "Browsing spaces", hub: "ProairetOS", capture: "Capture", downloads: "Downloads", devices: "Tabs from other devices", site: "This page", reading: "Reading list and notes", commands: "Commands and tabs" };
    const anchorOf = { spaces: () => spacesButton, hub: () => hubButton, capture: () => captureButton, downloads: () => downloadsButton, site: () => siteButton, reading: () => readingButton, commands: () => navBar };
    function show(name, data = null) {
      const wanted = anchorOf[name]?.();
      flyout.toggle(name, wanted?.getBoundingClientRect().width ? wanted : document.getElementById("PanelUI-menu-button"), NAMES[name], data);
    }
    // What its pages use.
    Object.assign(window, { velaFlyout: flyout, velaShow: show, velaSettings: openVela, velaOpen: (address, needs) => void send(address, needs), velaCommands: commands, velaRead: readLater, velaSearch: words => { window.gURLBar.focus(); window.gURLBar.value = words; window.gURLBar.startQuery({ searchString: words }); } });

    /** The space in use, by its icon and name. */
    function markSpace() {
      const manager = window.gZenWorkspaces;
      const list = manager?.workspaceEnabled && !manager.privateWindowOrDisabled ? manager.getWorkspaces() : [];
      const current = list.find(space => space.uuid === manager.activeWorkspace);
      const mark = spacesButton.querySelector(".vela-space-mark");
      const icon = current?.icon ?? "";
      const drawn = /^chrome:\/\/browser\/skin\/zen-icons\/[\w./-]+\.svg$/.test(icon);
      lead.hidden = !list.length;
      mark.textContent = !current || drawn ? "" : icon && icon.length <= 8 ? icon : spaceLetters(current.name);
      mark.toggleAttribute("vela-long", mark.textContent.length > 1);
      mark.style.setProperty("--icon", drawn ? `url("${icon}")` : "none");
      const text = current ? `Browsing space: ${current.name}` : NAMES.spaces;
      spacesButton.setAttribute("aria-label", text);
      spacesButton.setAttribute("tooltiptext", text);
    }
    for (const name of ["ZenWorkspacesUIUpdate", "ZenWorkspaceDataChanged"]) window.addEventListener(name, markSpace, { signal });
    // Going to another space is told to Zen's listeners, not sent as an event.
    const spaceChanged = () => { markSpace(); scheduleTabs(); };
    window.gZenWorkspaces?.addChangeListeners(spaceChanged);
    cleanups.push(() => window.gZenWorkspaces?.removeChangeListeners(spaceChanged));
    markSpace();

    /** Opens an address in ProairetOS when it can (`needs` is what its version has to know), else in a tab here. */
    async function send(address, needs, browser = window.gBrowser.selectedBrowser) {
      const userContextId = tabContainer(window.gBrowser.getTabForBrowser(browser));
      if (VelaBridge.app && Services.prefs.getBoolPref("vela.proairetos.openInApp", true)) {
        const { can } = await VelaBridge.about();
        if ((!needs || can.includes(needs)) && await VelaBridge.open(address)) return;
      }
      if (VelaBridge.app && Services.prefs.getBoolPref("vela.proairetos.openInApp", true)) { notOpened(address); return; }
      openInVela(address, userContextId);
    }
    /** A link to an app is its window, not the site: when it did not open, the page here is only the person's choice. */
    function notOpened(address) {
      say("ProairetOS didn’t open this page.", { label: "Open in Vela", run: () => openInVela(address) });
    }
    window.velaNotOpened = notOpened;
    window.velaSay = say;

    /* ---------- The page menu: Capture, Mneme and ProairetOS ----------
     * What was right-clicked goes along: the selected words, else the link, else the page. Capture shows it to look over
     * first. An address carries words in its # part, which no server receives. Private windows have none of these: nothing
     * leaves one for ProairetOS.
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
      const toCapture = item("vela-send-to-capture", () => {
        const what = picked();
        if (what) show("capture", { title: what.title || what.url, text: what.text, url: what.url });
      });
      const toMneme = item("vela-save-to-mneme", async () => {
        const what = picked();
        if (!what) return;
        const page = what.what === "link" ? { title: what.title || what.url, url: what.url } : { title: what.title, url: what.url, text: what.text };
        // Older versions of ProairetOS read a shorter address and only the page's name and address.
        const address = VelaBridge.noteAddress(page);
        await send(address, what.text || address.length > 4096 ? "note-text" : null, gContextMenu?.browser);
      });
      // The selected words as a new note in Notepad; a picture or PDF in the system's own app for it.
      const toNotepad = item("vela-open-in-notepad", async () => {
        const what = picked();
        if (what?.what !== "selection") return;
        const why = await VelaHandoff.note(what.title, what.text);
        if (why) notice(why);
      });
      // The page, or the words selected on it, to the app that keeps its kind: a submenu of the apps added in ProairetOS.
      const toApp = xul("menu", { id: "vela-send-to-app", hidden: "true" });
      const toAppList = xul("menupopup");
      toApp.append(toAppList);
      toAppList.addEventListener("popupshowing", event => {
        event.stopPropagation();
        const what = picked(), browser = gContextMenu?.browser;
        toAppList.replaceChildren(...sendable(what).map(to => {
          const entry = xul("menuitem", { label: SEND[to].label });
          entry.addEventListener("command", () => void sendTo(to, browser, what));
          return entry;
        }));
      });
      // An event is read from what the site says about the page, which selected words do not carry.
      // A link's page is not open here, so only an app that reads one for itself takes it.
      const sendable = what => !what ? [] : what.what === "link" ? targets.filter(to => to === "recipe" && abilities.includes("send-link")) : targets.filter(to => to !== "event" || what.what === "page");
      let copy = null;
      const inApp = item("vela-open-in-app", async () => {
        if (copy) await VelaHandoff.openCopy(copy.app, copy).catch(error => { console.warn("Vela: could not open a copy", error); notice(`Couldn’t open this in ${copy.app.name}.`); });
      });
      const toSpace = item("vela-save-to-space", async () => {
        const what = picked(), space = VelaSpaces.current(window);
        if (!what?.url || !space) return;
        await VelaSpaces.add(space.uuid, "sites", { url: what.url, title: what.title || what.url });
        notice(`Saved in ${space.name}.`);
      });
      const linkThere = item("vela-link-in-proairetos", async () => {
        const link = webPageURL(gContextMenu?.linkURL)?.href;
        if (link && !(await VelaBridge.open(link))) notOpened(link);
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
        void readAbilities();
        toNotepad.hidden = what?.what !== "selection" || !abilities.includes("notepad") || !Services.prefs.getBoolPref("vela.proairetos.notepad", true);
        const space = VelaSpaces.current(window);
        toSpace.hidden = !space || !what?.url || what.what === "selection";
        if (space) toSpace.setAttribute("label", `Save ${name} in ${space.name}`);
        toApp.hidden = !sendable(what).length;
        toApp.setAttribute("label", `Send ${name} to`);
        copy = appCopy();
        inApp.hidden = !copy;
        if (copy) inApp.setAttribute("label", `Open ${copy.kind} in ${copy.app.name}`);
        toCapture.setAttribute("label", `Capture ${name}`);
        toMneme.setAttribute("label", `Save ${name} to Mneme`);
        const inSession = Boolean(VelaBridge.app);
        const link = gContextMenu?.onLink && VelaBridge.supports(gContextMenu.linkURL);
        linkThere.hidden = linkHere.hidden = !inSession || !link;
        pageThere.hidden = !inSession || what?.what !== "page" || !VelaBridge.supports(what.url);
      };
      function appCopy() {
        const context = typeof gContextMenu === "undefined" ? null : gContextMenu;
        if (!context?.browser || !Services.prefs.getBoolPref("vela.open.defaultApps", true)) return null;
        const { browser } = context;
        const referrerInfo = context.contentData?.referrerInfo;
        if (context.onImage && webPageURL(context.mediaURL)) {
          const type = context.contentData?.contentType ?? "";
          const leaf = URL.parse(context.mediaURL).pathname.split("/").pop();
          const app = VelaHandoff.defaultApp({ type: /^image\//.test(type) ? type : "", name: /\.\w+$/.test(leaf) ? leaf : "picture.png" });
          return app && { app, kind: "picture", url: context.mediaURL, type, browser, referrerInfo };
        }
        if (browser.contentPrincipal?.spec?.startsWith("resource://pdf.js") || browser.documentContentType === "application/pdf") {
          const url = webPageURL(browser.currentURI?.spec)?.href;
          const app = url && VelaHandoff.defaultApp({ type: "application/pdf", name: "a.pdf" });
          return app && { app, kind: "PDF", url, type: "application/pdf", browser };
        }
        return null;
      }
      toNotepad.setAttribute("label", "Open selection in Notepad");
      linkThere.setAttribute("label", "Open link in ProairetOS");
      linkHere.setAttribute("label", "Open link in Vela");
      pageThere.setAttribute("label", "Open page in ProairetOS");
      savePage.after(toCapture, toMneme, toApp, toNotepad, toSpace, inApp, pageThere);
      (document.getElementById("context-openlinkintab") || savePage).after(linkThere, linkHere);
      pageMenu.addEventListener("popupshowing", update, { signal });
    }

    /** What this ProairetOS answers, read ahead since a menu cannot wait. */
    var abilities = [];
    var targets = [];
    async function readAbilities() { [abilities, targets] = await Promise.all([VelaHandoff.abilities(), VelaHandoff.targets()]); }
    async function sendTo(to, browser = window.gBrowser.selectedBrowser, what = null) {
      const why = what?.what === "link" ? await VelaHandoff.sendLink(to, browser, what.url, what.title) : await VelaHandoff.send(to, browser, what?.text);
      if (why) notice(why);
    }
    void readAbilities();
    void VelaSpaces.ready();
    window.addEventListener("activate", () => void readAbilities(), { signal });
    function notice(text) { say(text); }

    /** One line from the browser, in Firefox's own notification bar. */
    function say(text, action) {
      const box = window.gNotificationBox;
      if (!box || window.closed) return;
      box.getNotificationWithValue("vela-notice")?.close();
      const shown = box.appendNotification("vela-notice", { label: text, priority: box.PRIORITY_INFO_MEDIUM }, action ? [{ label: action.label, callback: () => { action.run(); } }] : undefined);
      // It goes by itself, unless the pointer or the keyboard is on it.
      void Promise.resolve(shown).then(line => {
        const leave = () => { if (!line?.isConnected) return; if (line.matches(":hover, :focus-within")) window.setTimeout(leave, 2000); else line.close(); };
        window.setTimeout(leave, action ? 10000 : 6000);
      });
    }

    /* ---------- All tabs, and the Vela button ---------- */
    const navBar = document.getElementById("nav-bar");
    // Every tab as a list, with the ones closed lately (Firefox's own list needs a button Zen hides).
    const allTabs = xul("panel", { id: "vela-all-tabs", type: "arrow", role: "dialog", "aria-label": "All tabs" });
    const allTabsContent = xul("vbox", { id: "vela-all-tabs-content" });
    // Firefox no longer has a XUL text box; this is an ordinary field.
    const tabSearch = document.createElementNS("http://www.w3.org/1999/xhtml", "input");
    Object.assign(tabSearch, { id: "vela-tab-search", type: "search", placeholder: "Search" });
    tabSearch.setAttribute("aria-label", "Search tabs");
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
        const title = home ? HOME_NAME : (tab.label || "New tab");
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
    const velaButton = xul("toolbarbutton", {
      id: "vela-menu-button", class: "toolbarbutton-1 chromeclass-toolbar-additional",
      type: "menu", label: "Vela", tooltiptext: "Vela", removable: "false",
    });
    const menu = xul("menupopup", { id: "vela-menu", position: "after_end" });
    const sidebar = id => () => void window.SidebarController.toggle(id);
    const command = id => () => document.getElementById(id)?.doCommand();
    /** Firefox's own translation panel: the page is translated on this device, with languages downloaded when first used. */
    const translate = () => {
      const { button: mark } = window.FullPageTranslationsPanel.buttonElements;
      // Opened from the address bar's own mark when the page shows it, else from the toolbar.
      const from = new CustomEvent(mark.hidden ? "command" : "TranslationsParent:OfferTranslation");
      // Once the menu has gone, which would take the panel with it.
      window.setTimeout(() => void window.FullPageTranslationsPanel.open(from), 150);
    };
    // Each line: id, name, icon, what it does, and the key it answers to (the key as it is set now, never typed out here).
    for (const [id, label, icon, run, key] of [
      ["vela-menu-home", "Home", "home", () => window.gBrowser.selectedBrowser.fixupAndLoadURIString("about:home", { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() })],
      ["vela-menu-window", "New window", "window", command("cmd_newNavigator"), "key_newNavigator"],
      ["vela-menu-private", "New private window", "private", command("Tools:PrivateBrowsing"), "key_privatebrowsing"],
      [],
      ["vela-menu-bookmarks", "Bookmarks", "bookmarks", sidebar("viewBookmarksSidebar"), "viewBookmarksSidebarKb"],
      ["vela-menu-history", "History", "history", sidebar("viewHistorySidebar"), "key_gotoHistory"],
      ["vela-menu-downloads", "Downloads", "downloads", () => show("downloads")],
      ["vela-menu-devices", "Tabs from other devices", "devices", () => show("devices")],
      ["vela-menu-reading", "Reading list and notes", "read", () => show("reading"), "vela-key-reading"],
      ["vela-menu-commands", "Commands and tabs", "command", () => show("commands"), "vela-key-commands"],
      ["vela-menu-extensions", "Extensions", "extensions", () => window.BrowserAddonUI.openAddonsMgr(), "key_openAddons"],
      [],
      ["vela-menu-find", "Find in page", "search", command("cmd_find"), "key_find"],
      ["vela-menu-translate", "Translate page", "translate", translate],
      ["vela-menu-print", "Print", "print", command("cmd_print"), "printKb"],
      ["vela-menu-read", "Save page to reading list", "read", () => void readLater(), "vela-key-save"],
      ["vela-menu-space", "Save page in this space", "workspaces", async () => {
        const browser = window.gBrowser.selectedBrowser, space = VelaSpaces.current(window), page = webPageURL(browser.currentURI?.spec);
        if (!space || !page) return;
        await VelaSpaces.add(space.uuid, "sites", { url: page.href, title: browser.contentTitle || page.host });
        say(`Saved in ${space.name}.`);
      }],
      ["vela-menu-send", "Send page to device", "send", null],
    ]) {
      if (!id) { menu.append(xul("menuseparator")); continue; }
      if (["vela-menu-devices", "vela-menu-reading", "vela-menu-read", "vela-menu-space", "vela-menu-send"].includes(id) && privateWindow) continue;
      const item = xul(run ? "menuitem" : "menu", { id, label, class: run ? "menuitem-iconic" : "menu-iconic", image: `chrome://browser/content/vela-icons/${icon}.svg`, ...(key && document.getElementById(key) ? { key } : {}) });
      if (run) item.addEventListener("command", run); else item.append(xul("menupopup"));
      menu.append(item);
    }
    menu.addEventListener("popupshowing", event => {
      if (event.target !== menu) return;
      menu.querySelector("#vela-menu-translate").disabled = !translatable();
    }, { signal });
    function installablePage() {
      if (privateWindow || !Services.prefs.getBoolPref("vela.proairetos.websites", true)) return null;
      const page = webPageURL(window.gBrowser.selectedBrowser.currentURI?.spec);
      return page?.protocol === "https:" ? page : null;
    }
    function installWebsite() {
      const page = installablePage();
      if (!page) return;
      if (page.href.length > 2048) { say("This address is too long to install. Try the site’s home page."); return; }
      const browser = window.gBrowser.selectedBrowser;
      const name = browser.contentTitle?.trim().slice(0, 80) || page.host;
      const submit = async (title, badge, pinned) => {
        if (!Services.prefs.getBoolPref("vela.proairetos.websites", true)) return;
        say(`Installing ${title}…`);
        try {
          const error = await VelaHandoff.website(title, page.href, { badge, pinned });
          say(error ?? (pinned ? `${title} is in the dock and App Center.` : `${title} is in App Center.`));
        } catch (error) {
          console.warn("Vela: website installation failed", error);
          say("Couldn’t install this website. Try again.");
        }
      };
      // Let the application menu close first. Keep the original address through confirmation.
      window.setTimeout(() => {
        if (browser === window.gBrowser.selectedBrowser && installablePage()?.href === page.href) {
          show("install", { name, host: page.host, url: page.href, options: abilities.includes("website-options"), submit });
        }
      }, 150);
    }
    function readMenu() {
      if (privateWindow) return;
      const page = webPageURL(window.gBrowser.selectedBrowser.currentURI?.spec);
      const part = id => document.getElementById(id) ?? menu.querySelector("#" + id);
      part("vela-menu-read").hidden = !VelaReading.pageIn(window);
      part("vela-menu-space").hidden = !page || !VelaSpaces.current(window);
      const send = part("vela-menu-send"), { on, devices } = VelaSync.status;
      send.hidden = !page || !on || !devices.length;
      send.firstChild.replaceChildren(...devices.map(device => {
        const item = xul("menuitem", { label: device.name });
        item.addEventListener("command", async () => {
          const browser = window.gBrowser.selectedBrowser;
          say(await VelaSync.send(device.id, { url: page.href, title: browser.contentTitle || page.host }) ? `Sent to ${device.name}. It arrives when that device next syncs.` : "Couldn’t send this page.");
        });
        return item;
      }));
    }
    menu.addEventListener("popupshowing", event => { if (event.target === menu) readMenu(); }, { signal });
    velaButton.append(menu);
    // The button is not shown: the browser's own menu has most of the same lines, and takes the ones only this one had.
    velaButton.hidden = true;
    const mainView = window.PanelUI?.mainView;
    // Zen adds these to both the application menu and File menu.
    for (const kind of ["unsynced", "little"]) {
      mainView?.querySelector(`#appMenu-new-zen-${kind}-window-button`)?.remove();
      document.getElementById(`menu_new_zen_${kind}_window`)?.remove();
      document.getElementById(`zen-new-${kind}-window`)?.remove();
    }
    const ownRows = [];
    function fillMainMenu() {
      for (const row of ownRows.splice(0)) row.remove();
      readMenu();
      const row = (label, run) => {
        const element = xul("toolbarbutton", { class: "subviewbutton", label });
        element.addEventListener("command", run);
        ownRows.push(element);
        return element;
      };
      // Wait for the menu to close before opening another panel.
      const later = item => () => window.setTimeout(() => item.doCommand(), 150);
      const rows = ["home", "commands", "reading", "read", "devices", "space", "send"].flatMap(id => {
        const item = menu.querySelector("#vela-menu-" + id);
        if (!item || item.hidden) return [];
        if (item.localName === "menu") return [...item.firstChild.children].map(device => row(`Send page to ${device.getAttribute("label")}`, later(device)));
        return [row(item.getAttribute("label"), later(item))];
      });
      if (installablePage()) {
        // Capture the page immediately on click. The desktop can start while Vela is running.
        const install = row("Install this website", installWebsite);
        install.hidden = !abilities.includes("websites");
        rows.push(install);
        void readAbilities().then(() => {
          install.hidden = !installablePage() || !abilities.includes("websites");
        });
      }
      const settings = mainView.querySelector("#appMenu-settings-button");
      const put = elements => { if (settings) settings.before(...elements); else mainView.querySelector(".panel-subview-body")?.append(...elements); };
      const line = xul("toolbarseparator");
      ownRows.push(line);
      put([...rows, line]);
    }
    mainView?.addEventListener("ViewShowing", fillMainMenu, { signal });
    cleanups.push(() => { for (const row of ownRows) row.remove(); });

    const toolbarButton = (id, label, run) => {
      const element = xul("toolbarbutton", { id, class: "toolbarbutton-1 chromeclass-toolbar-additional", label, tooltiptext: label, "aria-haspopup": "dialog", "aria-expanded": "false", removable: "false" });
      element.addEventListener("command", run);
      return element;
    };
    const hubButton = toolbarButton("vela-hub-button", NAMES.hub, () => show("hub"));
    // Downloads stand in the toolbar from the first one of this window's time until the list is looked at after they end.
    const downloadsButton = toolbarButton("vela-downloads-button", NAMES.downloads, () => { show("downloads"); });
    downloadsButton.hidden = true;
    void followDownloads();
    async function followDownloads() {
      const { Downloads } = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
      const list = await Downloads.getList(privateWindow ? Downloads.PRIVATE : Downloads.PUBLIC);
      const known = new WeakSet(await list.getAll());
      const running = new Set();
      const note = download => {
        if (known.has(download) && download.stopped && !running.has(download)) return;
        if (download.stopped) running.delete(download); else running.add(download);
        downloadsButton.hidden = false;
        downloadsButton.toggleAttribute("vela-busy", running.size > 0);
        const text = running.size ? `Downloads: ${running.size} in progress` : NAMES.downloads;
        downloadsButton.setAttribute("tooltiptext", text);
        downloadsButton.setAttribute("aria-label", text);
      };
      const view = { onDownloadAdded: note, onDownloadChanged: note, onDownloadRemoved: download => { running.delete(download); downloadsButton.toggleAttribute("vela-busy", running.size > 0); } };
      if (signal.aborted) return;
      await list.addView(view);
      cleanups.push(() => void list.removeView(view));
      document.getElementById("vela-flyout").addEventListener("popuphidden", event => {
        if (event.target.getAttribute("vela-page") === "downloads" && !running.size) downloadsButton.hidden = true;
      }, { signal });
    }

    /* ---------- What the browser can do: one list for the page tools, the command bar and Vela's keys ---------- */
    async function readLater() {
      const saved = await VelaReading.savePage(window);
      if (!saved) { say("Couldn’t save this page to the reading list."); return; }
      say(saved.known ? `${saved.title} is already in the reading list.` : `${saved.title} saved to the reading list.`, saved.known ? null : { label: "Undo", run: () => VelaReading.remove(saved.id) });
    }
    /** Reader view with its own voice controls started; it says so when the device has no voices. */
    async function readAloud() {
      const browser = window.gBrowser.selectedBrowser;
      if (!browser.currentURI.spec.startsWith("about:reader?")) command("View:ReaderView")();
      for (let tries = 0; tries < 40 && !browser.currentURI.spec.startsWith("about:reader?"); tries++) await new Promise(resolve => window.setTimeout(resolve, 150));
      const answer = await browser.browsingContext?.currentWindowGlobal?.getActor("VelaArticle").sendQuery("aloud").catch(() => null);
      // Firefox says so itself when the system's voices are missing altogether.
      if (answer !== "started" && !window.gBrowser.getNotificationBox(browser).allNotifications.some(each => each.getAttribute("value")?.startsWith("speech-dispatcher"))) say(answer === "no-voices" ? "No voices are installed on this device, so Vela can’t read aloud." : "Couldn’t read this page aloud.");
    }
    /** Read each time: `{ id, label, icon, run, keys, hidden, disabled }`; `tool` is shown for the page in view. */
    function commands() {
      const { selectedBrowser: browser, selectedTab } = window.gBrowser;
      const enabled = id => { const element = document.getElementById(id); return Boolean(element) && element.getAttribute("disabled") !== "true"; };
      const keyed = id => VelaKeys.text(window, id);
      const reader = browser.currentURI?.spec.startsWith("about:reader?"), site = siteOf(browser), page = VelaReading.pageIn(window);
      const saved = page && VelaReading.at(page.url);
      return [
        { id: "reader", tool: true, label: reader ? "Close reader view" : "Reader view", short: "Reader", icon: "read", run: command("View:ReaderView"), keys: keyed("key_toggleReaderMode"), disabled: !reader && !browser.isArticle },
        { id: "aloud", tool: true, label: "Read aloud", icon: "speaker", run: () => void readAloud(), disabled: !reader && !browser.isArticle },
        { id: "save", tool: true, label: "Save page to reading list", short: saved && !saved.readAt ? "Saved" : "Read later", icon: saved && !saved.readAt ? "check" : "plus", run: () => void readLater(), keys: keyed("vela-key-save"), hidden: privateWindow, disabled: !page || Boolean(saved && !saved.readAt) },
        { id: "note", tool: true, label: "New note", short: "Note", icon: "note", run: () => show("reading", { note: true }), keys: keyed("vela-key-note"), hidden: privateWindow },
        { id: "screenshot", tool: true, label: "Screenshot", icon: "camera", run: command("Browser:Screenshot"), keys: keyed("key_screenshot"), disabled: !site || !enabled("Browser:Screenshot") },
        { id: "pip", tool: true, label: "Picture-in-picture", short: "Pop out video", icon: "pip", words: "video", run: command("View:PictureInPicture"), keys: keyed("key_togglePictureInPicture"), disabled: !site || !enabled("View:PictureInPicture") },
        { id: "translate", tool: true, label: "Translate page", short: "Translate", icon: "translate", run: translate, disabled: !translatable() },
        { id: "find", tool: true, label: "Find in page", short: "Find", icon: "search", run: command("cmd_find"), keys: keyed("key_find") },
        { id: "print", tool: true, label: "Print", icon: "print", run: command("cmd_print"), keys: keyed("printKb"), disabled: !enabled("cmd_print") },
        { id: "address", label: "Copy address", icon: "page", words: "link url", run: command("cmd_zenCopyCurrentURL"), keys: keyed("zen-copy-url"), disabled: !site },
        { id: "site", label: "This page", icon: "sliders", words: "site permissions zoom sound autoplay dark", run: () => show("site"), keys: keyed("vela-key-site") },
        { id: "new-tab", label: "New tab", icon: "new-tab", run: () => window.BrowserCommands.openTab(), keys: keyed("key_newNavigatorTab") },
        { id: "close", label: "Close tab", icon: "close", run: command("cmd_close"), keys: keyed("key_close") },
        { id: "reopen", label: "Reopen closed tab", icon: "undo", run: command("History:RestoreLastClosedTabOrWindowOrSession"), keys: keyed("key_restoreLastClosedTabOrWindowOrSession"), disabled: !enabled("History:RestoreLastClosedTabOrWindowOrSession") },
        { id: "duplicate", label: "Duplicate tab", icon: "tabs", run: () => { window.gBrowser.selectedTab = window.gBrowser.duplicateTab(selectedTab); }, keys: keyed("zen-duplicate-tab") },
        { id: "pin", label: selectedTab.pinned ? "Unpin tab" : "Pin tab", icon: "star", run: () => (selectedTab.pinned ? window.gBrowser.unpinTab(selectedTab) : window.gBrowser.pinTab(selectedTab)) },
        { id: "mute", label: browser.audioMuted ? "Unmute tab" : "Mute tab", icon: browser.audioMuted ? "speaker" : "speaker-muted", run: () => selectedTab.toggleMuteAudio(), keys: keyed("key_toggleMute") },
        { id: "split", label: "Split view", icon: "split", words: "beside two pages", run: () => split.menu.openPopup(splitButton.hidden ? document.getElementById("PanelUI-menu-button") : splitButton, "after_end"), keys: keyed("vela-key-split") },
        { id: "window", label: "New window", icon: "window", run: command("cmd_newNavigator"), keys: keyed("key_newNavigator") },
        { id: "private", label: "New private window", icon: "private", run: command("Tools:PrivateBrowsing"), keys: keyed("key_privatebrowsing") },
        { id: "reading", label: "Reading list and notes", icon: "read", run: () => show("reading"), keys: keyed("vela-key-reading"), hidden: privateWindow },
        { id: "notes", label: "Notes", icon: "note", run: () => show("reading", { tab: "notes" }), hidden: privateWindow },
        { id: "bookmark", label: "Bookmark page", icon: "star", run: command("Browser:AddBookmarkAs"), keys: keyed("addBookmarkAsKb"), disabled: !site },
        { id: "bookmarks", label: "Bookmarks", icon: "bookmarks", run: sidebar("viewBookmarksSidebar"), keys: keyed("viewBookmarksSidebarKb") },
        { id: "history", label: "History", icon: "history", run: sidebar("viewHistorySidebar"), keys: keyed("key_gotoHistory") },
        { id: "downloads", label: "Downloads", icon: "downloads", run: () => show("downloads") },
        { id: "devices", label: "Tabs from other devices", icon: "devices", run: () => show("devices"), hidden: privateWindow },
        { id: "extensions", label: "Extensions", icon: "extensions", words: "add-ons", run: () => window.BrowserAddonUI.openAddonsMgr("addons://list/extension"), keys: keyed("key_openAddons") },
        { id: "capture", label: "Capture this page", icon: "capture", run: () => void capturePage(), keys: keyed("vela-key-capture"), hidden: privateWindow || !VelaBridge.app, disabled: !site },
        ...targets.map(to => ({ id: `send-${to}`, label: `Send page to ${SEND[to].label}`, icon: "proairetos", words: "app", run: () => void sendTo(to), hidden: privateWindow, disabled: !webPageURL(browser.currentURI?.spec) })),
        { id: "hub", label: "ProairetOS Hub", icon: "proairetos", run: () => show("hub"), keys: keyed("vela-key-hub"), hidden: privateWindow || !VelaBridge.app },
        { id: "import", label: "Import from another browser", icon: "install", words: "bookmarks passwords", run: () => void VelaFirst.bringIn(window), hidden: privateWindow },
        ...[["appearance", "Appearance", "palette"], ["tabs", "Tabs and pages", "tabs"], ["newtab", "New tab page", "new-tab"], ["reading", "Reading list and notes", "read"], ["keyboard", "Keyboard shortcuts", "keyboard"], ["proairetos", "ProairetOS", "proairetos"], ["sync", "Sync", "sync"]]
          .map(([section, label, mark]) => ({ id: `settings-${section}`, label: `Settings: ${label}`, icon: mark, words: "vela preferences", run: () => openVela(section) })),
        { id: "browser-settings", label: "Settings", icon: "settings", words: "firefox preferences", run: () => window.openPreferences() },
      ];
    }
    function translatable() {
      const { TranslationsParent } = ChromeUtils.importESModule("resource://gre/actors/TranslationsParent.sys.mjs");
      return Boolean(webPageURL(window.gBrowser.selectedBrowser.currentURI?.spec)) && Services.prefs.getBoolPref("browser.translations.enable", true) && !TranslationsParent.isFullPageTranslationsRestrictedForPage(window.gBrowser);
    }
    cleanups.push(VelaKeys.add(window, name => {
      if (name === "commands") { show("commands"); return; }
      const wanted = commands().find(each => each.id === name);
      if (wanted && !wanted.hidden && !wanted.disabled) void wanted.run();
    }));
    cleanups.push(VelaSite.follow(window));

    // This page's tools and its site's settings, first in the address bar. Zen's own panel there keeps the extensions.
    const siteButton = xul("hbox", { id: "vela-site-button", role: "button", class: "identity-box-button", tooltiptext: NAMES.site, "aria-label": NAMES.site, "aria-haspopup": "dialog", "aria-expanded": "false" });
    siteButton.append(xul("image", { class: "urlbar-icon" }));
    siteButton.addEventListener("click", event => { if (event.button === 0) { event.stopPropagation(); show("site"); } });
    siteButton.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); show("site"); } });
    const readingButton = toolbarButton("vela-reading-button", NAMES.reading, () => show("reading"));

    // Capture in the address bar, before the bookmark star, while a page that can be captured is in view.
    const captureButton = xul("hbox", { id: "vela-capture-button", role: "button", class: "urlbar-page-action", tooltiptext: "Capture this page", "aria-label": "Capture this page", "aria-haspopup": "dialog", hidden: "true" });
    captureButton.append(xul("image", { class: "urlbar-icon" }));
    const capturePage = async () => {
      const browser = window.gBrowser.selectedBrowser;
      const page = webPageURL(browser.currentURI?.spec);
      if (!page || privateWindow) return;
      let text = "";
      try { text = ((await browser.finder.getInitialSelection())?.selectedText ?? "").trim(); } catch { /* The page is captured without it. */ }
      if (window.gBrowser.selectedBrowser === browser) show("capture", { title: (browser.contentTitle || page.host).trim(), text, url: page.href });
    };
    captureButton.addEventListener("click", event => { if (event.button === 0) void capturePage(); });
    captureButton.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); void capturePage(); } });
    /** The Hub and the address bar's Capture belong to a ProairetOS session, never to a private window. */
    function showOwnButtons() {
      const here = !privateWindow && Boolean(VelaBridge.app);
      readingButton.hidden = privateWindow || !Services.prefs.getBoolPref("vela.reading.button", false);
      hubButton.hidden = !here || !Services.prefs.getBoolPref("vela.hub.show", true);
      captureButton.hidden = !here || !Services.prefs.getBoolPref("vela.capture.button", true) || !webPageURL(window.gBrowser.selectedBrowser.currentURI?.spec);
    }
    window.gBrowser.tabContainer.addEventListener("TabSelect", showOwnButtons, { signal });
    const located = { onLocationChange: (browser, progress) => { if (progress.isTopLevel && browser === window.gBrowser.selectedBrowser) showOwnButtons(); } };
    window.gBrowser.addTabsProgressListener(located);
    cleanups.push(() => window.gBrowser.removeTabsProgressListener(located));
    watchPref("vela.hub.show", showOwnButtons);
    watchPref("vela.capture.button", showOwnButtons);
    watchPref("vela.reading.button", showOwnButtons);

    function placeToolbarButtons() {
      const panelButton = document.getElementById("PanelUI-button");
      const own = [splitButton, downloadsButton, readingButton, hubButton, velaButton];
      if (panelButton && own.some((each, at) => each.nextSibling !== (own[at + 1] ?? panelButton))) panelButton.before(...own);
      const star = document.getElementById("star-button-box");
      if (star && captureButton.nextSibling !== star) star.before(captureButton);
      const about = document.getElementById("zen-site-data-icon-button")?.parentElement ?? document.getElementById("identity-icon-box");
      if (about && siteButton.nextSibling !== about) about.before(siteButton);
    }
    showOwnButtons();
    placeToolbarButtons();
    // Zen rebuilds the toolbar when its layout settings change; put the buttons back where they belong.
    if (navBar) {
      const toolbarWatch = new MutationObserver(() => placeToolbarButtons());
      toolbarWatch.observe(navBar, { childList: true });
      cleanups.push(() => toolbarWatch.disconnect());
    }
    cleanups.push(() => { for (const each of [velaButton, hubButton, downloadsButton, readingButton, captureButton, siteButton]) each.remove(); });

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
      window.addEventListener("resize", placeUrlbar, { signal });
      placeUrlbar();
      cleanups.push(() => urlbarWatch.disconnect());
      cleanups.push(VelaResults.follow(window));
    }

    /* ---------- Colors (VelaPalette.sys.mjs) ---------- */
    cleanups.push(VelaPalette.follow(window));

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
      VelaHub.start();
      ChromeUtils.importESModule(VELA + "VelaWidgets.sys.mjs").VelaWidgets.start();
      const { tabContainer: realTabs } = window.gBrowser;
      const tabsMoved = () => VelaSync.tabsChanged();
      for (const name of ["TabOpen", "TabClose", "TabAttrModified", "TabMove"]) realTabs.addEventListener(name, tabsMoved, { signal });
    }

    renderTabs();
    root.setAttribute("vela-ready", "true");
    if (!privateWindow) void VelaFirst.offer(window, openVela);
  }

  if (document.readyState === "complete") initialize();
  else window.addEventListener("load", initialize, { once: true });
})();
