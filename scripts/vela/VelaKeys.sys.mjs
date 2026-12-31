/* Vela's own keyboard shortcuts, and the browser's common ones, for the list in Vela settings. A key is an ordinary <key> of
 * the window, so Firefox's own store (CustomKeys, customKeys.json) keeps a change and puts it in every window.
 */
const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  CustomKeys: "moz-src:///browser/components/customkeys/CustomKeys.sys.mjs",
  ShortcutUtils: "resource://gre/modules/ShortcutUtils.sys.mjs",
});
/** Vela's keys: id → [the command it runs, its usual key]. One without a key is there to be given one. */
export const OWN = {
  "vela-key-commands": ["commands", { modifiers: "accel", key: "K" }],
  "vela-key-site": ["site"], "vela-key-reading": ["reading"], "vela-key-save": ["save"], "vela-key-note": ["note"],
  "vela-key-capture": ["capture"], "vela-key-hub": ["hub"], "vela-key-split": ["split"],
};
export const KEYS = [
  ["Vela", [["vela-key-commands", "Commands and tabs"], ["vela-key-site", "This page"], ["vela-key-reading", "Reading list and notes"], ["vela-key-save", "Save page to reading list"], ["vela-key-note", "New note"], ["vela-key-split", "Split view"], ["vela-key-capture", "Capture this page"], ["vela-key-hub", "ProairetOS Hub"]]],
  ["Tabs and windows", [["key_newNavigatorTab", "New tab"], ["key_close", "Close tab"], ["key_restoreLastClosedTabOrWindowOrSession", "Reopen closed tab"], ["key_toggleMute", "Mute tab"], ["zen-duplicate-tab", "Duplicate tab"], ["key_newNavigator", "New window"], ["key_privatebrowsing", "New private window"]]],
  ["Browsing spaces", [["zen-workspace-forward", "Next space"], ["zen-workspace-backward", "Previous space"]]],
  ["Page", [["focusURLBar", "Address bar"], ["key_reload", "Reload"], ["key_find", "Find in page"], ["key_toggleReaderMode", "Reader view"], ["key_screenshot", "Screenshot"], ["key_togglePictureInPicture", "Picture-in-picture"], ["printKb", "Print"], ["key_savePage", "Save page as"], ["zen-copy-url", "Copy address"]]],
  ["Library", [["addBookmarkAsKb", "Bookmark page"], ["viewBookmarksSidebarKb", "Bookmarks"], ["key_gotoHistory", "History"], ["key_openAddons", "Extensions"]]],
];
const NAMES = new Map(KEYS.flatMap(([, keys]) => keys));
const same = (a, b) => ["key", "keycode"].every(each => (a[each] ?? "").toLowerCase() === (b[each] ?? "").toLowerCase()) && mods(a) === mods(b);
const mods = value => (value.modifiers ?? "").split(/[\s,]+/).filter(Boolean).map(each => (each === "control" ? "accel" : each)).sort().join();
const read = element => ({ modifiers: element.getAttribute("modifiers") ?? "", key: element.getAttribute("key") ?? "", keycode: element.getAttribute("keycode") ?? "" });

export const VelaKeys = {
  /** Vela's keys in one window. `run(name)` carries a command out. */
  add(window, run) {
    const { document } = window;
    const set = document.createXULElement("keyset");
    set.id = "vela-keyset";
    for (const [id, [name, usual]] of Object.entries(OWN)) {
      const key = document.createXULElement("key");
      key.id = id;
      for (const [attribute, value] of Object.entries(usual ?? {})) key.setAttribute(attribute, value);
      key.addEventListener("command", () => run(name));
      set.append(key);
    }
    // Ctrl+K went to the address bar, as Ctrl+L does. One chosen for it by the person stays.
    const search = document.getElementById("key_search");
    if (search && !lazy.CustomKeys.getDefaultKey("key_search")) for (const each of ["data-l10n-id", "key", "modifiers"]) search.removeAttribute(each);
    document.getElementById("mainKeyset").after(set);
    return () => set.remove();
  },
  /** The keys as they are set in a window now: `{ id, name, text, changed }` by group, only the ones this version has. */
  list(window) {
    return KEYS.map(([title, keys]) => [title, keys.flatMap(([id, name]) => {
      const element = window.document.getElementById(id);
      return element?.localName === "key" ? [{ id, name, text: this.text(window, id), changed: Boolean(lazy.CustomKeys.getDefaultKey(id)) }] : [];
    })]).filter(([, keys]) => keys.length);
  },
  text(window, id) {
    const element = window.document.getElementById(id);
    const { key, keycode } = element ? read(element) : {};
    return key || keycode ? lazy.ShortcutUtils.prettifyShortcut(element) : "";
  },
  /** What a pressed key makes, or null while only Shift, Ctrl or the like are down, or when it would take a letter from typing. */
  fromEvent(event) {
    if (["Control", "Shift", "Alt", "Meta", "OS", "AltGraph", "Dead", "Process", "Unidentified"].includes(event.key)) return null;
    const modifiers = [event.ctrlKey && "accel", event.altKey && "alt", event.shiftKey && "shift", event.metaKey && "meta"].filter(Boolean).join(",");
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(event.key)) return { modifiers, keycode: `VK_${event.key}` };
    if (!event.ctrlKey && !event.altKey && !event.metaKey) return null;
    const named = { ArrowUp: "VK_UP", ArrowDown: "VK_DOWN", ArrowLeft: "VK_LEFT", ArrowRight: "VK_RIGHT", PageUp: "VK_PAGE_UP", PageDown: "VK_PAGE_DOWN", Home: "VK_HOME", End: "VK_END", Insert: "VK_INSERT", Delete: "VK_DELETE", Backspace: "VK_BACK", Enter: "VK_RETURN", Tab: "VK_TAB" }[event.key];
    if (named) return { modifiers, keycode: named };
    // The letter on the key, whatever Shift or Alt turned it into.
    const letter = /^Key([A-Z])$/.exec(event.code)?.[1] ?? /^Digit(\d)$/.exec(event.code)?.[1] ?? event.key;
    return [...letter].length === 1 && letter !== " " ? { modifiers, key: letter.toUpperCase() } : null;
  },
  /** The other key with this shortcut in a window, as `{ id, name }`, or null. */
  taken(window, id, value) {
    for (const element of window.document.querySelectorAll("keyset key[id]")) {
      if (element.id === id || element.getAttribute("disabled") === "true" && element.id !== "key_toggleReaderMode" || !same(read(element), value)) continue;
      return { id: element.id, name: NAMES.get(element.id) ?? "another command", reserved: element.getAttribute("internal") === "true" };
    }
    return null;
  },
  set(id, value) { lazy.CustomKeys.changeKey(id, { modifiers: value.modifiers || undefined, key: value.key, keycode: value.keycode }); },
  clear(id) { lazy.CustomKeys.clearKey(id); },
  reset(id) { lazy.CustomKeys.resetKey(id); },
};
