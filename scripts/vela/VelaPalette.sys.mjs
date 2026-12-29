/* The colors in use, for every window and page: Vela's own, or the system's; in a ProairetOS session the ones chosen
 * there, which it writes into GTK's stylesheet (packages/desktop-app/theme.cjs). One reader for the whole browser: while a
 * window is open and system colors are on, it looks every 3 s at the file's time only, and reads it when that changed.
 */
const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  VelaBridge: "chrome://browser/content/vela/VelaBridge.sys.mjs",
  clearInterval: "resource://gre/modules/Timer.sys.mjs",
  setInterval: "resource://gre/modules/Timer.sys.mjs",
});

export const COLORS = "vela.theme.colors";
const PAGE_SHEET = "vela.theme.page-sheet";
const TRANSPARENT = "zen.widget.linux.transparency";
const ROLES = { base: "window_bg_color", surface: "view_bg_color", raised: "card_bg_color", text: "window_fg_color", accent: "accent_bg_color" };
const LOOK = 3000;
/** The browser's own pages and dialogs, which take the colors in use and vela/pages.css. Never a website. */
const DOCUMENTS = `url-prefix("about:preferences"), url-prefix("about:settings"), url-prefix("about:addons"), url-prefix("about:config"),
  url-prefix("about:logins"), url-prefix("about:support"), url-prefix("about:processes"), url-prefix("about:policies"),
  url-prefix("chrome://browser/content/preferences/"), url-prefix("chrome://browser/content/places/"), url-prefix("chrome://browser/content/sanitize"),
  url-prefix("chrome://global/content/commonDialog"), url-prefix("chrome://global/content/print"), url-prefix("chrome://mozapps/content/")`;
const PAGES = "chrome://browser/content/vela/pages.css";

const channel = value => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const luminance = hex => [1, 3, 5].map(at => channel(parseInt(hex.slice(at, at + 2), 16) / 255)).reduce((sum, value, at) => sum + value * [0.2126, 0.7152, 0.0722][at], 0);
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/** Black or white, whichever reads better on `color`. */
const inkOn = color => (contrast(color, "#000000") >= contrast(color, "#ffffff") ? "#000000" : "#ffffff");

/** The colors in a stylesheet ProairetOS wrote, or null: all of them or none. */
export function readBlock(css) {
  const block = css.match(/\/\* proairetos-session begin:[^]*?\*\/([^]*?)\/\* proairetos-session end \*\//)?.[1];
  if (!block) return null;
  const values = {};
  for (const [role, name] of Object.entries(ROLES)) {
    const color = block.match(new RegExp(`@define-color\\s+${name}\\s+(#[0-9a-fA-F]{6});`))?.[1];
    if (!color) return null;
    values[role] = color.toLowerCase();
  }
  return { ...values, ink: inkOn(values.accent) };
}

const windows = new Set();
let values = null;
let material = false;
let modified = -1;
let timer = 0;
let reading = null;

function file() {
  const config = Services.env.get("XDG_CONFIG_HOME") || PathUtils.join(Services.dirsvc.get("Home", Ci.nsIFile).path, ".config");
  return PathUtils.join(config, "gtk-3.0", "gtk.css");
}
const system = () => Services.prefs.getStringPref(COLORS, "system") !== "vela";

/** The new tab page runs in a process of its own and reads no files, so the colors reach it as a user sheet for it alone. */
function handToPages() {
  const service = Cc["@mozilla.org/content/style-sheet-service;1"].getService(Ci.nsIStyleSheetService);
  const pages = Services.io.newURI(PAGES);
  if (!service.sheetRegistered(pages, service.USER_SHEET)) service.loadAndRegisterSheet(pages, service.USER_SHEET);
  const css = values && system() ? `@-moz-document url("about:home"), url("about:newtab"), url-prefix("about:home?"), url-prefix("about:newtab?"), url("about:privatebrowsing"), ${DOCUMENTS} {
:root { color-scheme: ${luminance(values.base) > 0.45 ? "light" : "dark"} !important; ${Object.entries(values).map(([role, color]) => `--lamplight-${role}: ${color} !important;`).join(" ")} --vela-session-accent: ${values.accent} !important; --mark-shade: 48% !important; --mark-pale: 62% !important; }
}` : "";
  const next = css ? "data:text/css;charset=utf-8," + encodeURIComponent(css) : "";
  const previous = Services.prefs.getStringPref(PAGE_SHEET, "");
  if (previous && previous !== next) {
    const uri = Services.io.newURI(previous);
    if (service.sheetRegistered(uri, service.USER_SHEET)) service.unregisterSheet(uri, service.USER_SHEET);
  }
  // A registered sheet lasts only while the browser runs, so after a restart the same one is registered again.
  if (next && !service.sheetRegistered(Services.io.newURI(next), service.USER_SHEET)) service.loadAndRegisterSheet(Services.io.newURI(next), service.USER_SHEET);
  if (previous !== next) Services.prefs.setStringPref(PAGE_SHEET, next);
}

const COPIED = ["vela-colors", "vela-desktop-palette"];
/** Keeps another document of the browser (a sidebar panel, about:vela) in a window's colors. Returns what stops it. */
export function mirrorColors(window, root) {
  const source = window.document.documentElement;
  const copy = () => {
    for (const name of COPIED) if (source.hasAttribute(name)) root.setAttribute(name, source.getAttribute(name)); else root.removeAttribute(name);
    for (const role of [...Object.keys(ROLES), "ink"]) {
      const value = source.style.getPropertyValue("--lamplight-" + role);
      if (value) root.style.setProperty("--lamplight-" + role, value); else root.style.removeProperty("--lamplight-" + role);
    }
    root.style.setProperty("color-scheme", source.style.getPropertyValue("color-scheme") || "light dark");
  };
  copy();
  const watch = new window.MutationObserver(copy);
  watch.observe(source, { attributes: true, attributeFilter: ["style", ...COPIED] });
  return () => watch.disconnect();
}

function paint(window) {
  const root = window.document.documentElement;
  root.setAttribute("vela-colors", system() ? "system" : "vela");
  const here = system() ? values : null;
  root.toggleAttribute("vela-desktop-palette", Boolean(here));
  for (const role of [...Object.keys(ROLES), "ink"]) {
    if (here) root.style.setProperty("--lamplight-" + role, here[role]); else root.style.removeProperty("--lamplight-" + role);
  }
  root.style.setProperty("color-scheme", here ? (luminance(here.base) > 0.45 ? "light" : "dark") : "");
  root.toggleAttribute("vela-material", material);
}
function paintAll() { for (const window of windows) paint(window); handToPages(); }

/** Whether ProairetOS draws a material behind Vela's windows now. Without it every surface is opaque. */
async function readMaterial() {
  const { can } = await lazy.VelaBridge.about();
  const next = can.includes("material");
  if (next === material) return;
  material = next;
  // For this run of the browser only: the default value, never the person's own.
  Services.prefs.getDefaultBranch("").setBoolPref(TRANSPARENT, material);
  for (const window of windows) paint(window);
}

async function read() {
  let next = null;
  try {
    const path = file();
    const info = await IOUtils.stat(path);
    if (info.lastModified === modified) return;
    modified = info.lastModified;
    next = info.size <= 262144 ? readBlock(await IOUtils.readUTF8(path)) : null;
  } catch {
    if (modified === 0) return;
    modified = 0;
  }
  if (JSON.stringify(next) === JSON.stringify(values)) return;
  values = next;
  paintAll();
}
function look() {
  reading ??= Promise.all([system() ? read() : null, readMaterial()]).catch(error => console.warn("Vela: the ProairetOS colors could not be read", error)).finally(() => { reading = null; });
  return reading;
}

const watcher = { observe() { modified = -1; paintAll(); void look(); } };

export const VelaPalette = {
  get values() { return system() ? values : null; },
  /** Keeps a window in the colors in use until it closes. */
  follow(window) {
    windows.add(window);
    paint(window);
    if (windows.size === 1) {
      Services.prefs.addObserver(COLORS, watcher);
      timer = lazy.setInterval(look, LOOK);
      handToPages();
    }
    void look();
    return () => {
      windows.delete(window);
      if (windows.size) return;
      Services.prefs.removeObserver(COLORS, watcher);
      lazy.clearInterval(timer);
    };
  },
  look,
};
