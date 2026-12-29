/* Small helpers for Vela's own pages (about:vela and the sidebar's panels). */
/** An element: `on…` listeners, plain attributes, text for strings. Never HTML from a string. */
export function el(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (name.startsWith("on")) element.addEventListener(name.slice(2), value);
    else if (name === "class") element.className = value;
    else if (["checked", "disabled", "value", "hidden", "draggable", "selected"].includes(name)) element[name] = value;
    else element.setAttribute(name, value === true ? "" : value);
  }
  element.append(...children.flat().filter(child => child !== null && child !== undefined && child !== false));
  return element;
}
export const ICONS = "chrome://browser/content/vela-icons/";
/** An icon drawn in the text's color. */
export const icon = name => el("span", { class: "v-icon", style: `--icon: url("${ICONS}${name}.svg")`, "aria-hidden": "true" });
export const button = (label, onclick, props = {}) => el("button", { type: "button", class: "v-button", ...props, onclick }, label);
export function iconButton(name, label, onclick, props = {}) {
  return el("button", { type: "button", class: "v-icon-button", title: label, "aria-label": label, ...props, onclick }, icon(name));
}
/** The window around this page (the browser window for a tab or a sidebar). */
export const browserWindow = () => window.browsingContext.topChromeWindow;

/** One line at the foot, with one action when something can be taken back. */
let noticeTimer = 0;
export function say(text, action) {
  const box = document.getElementById("notice");
  clearTimeout(noticeTimer);
  box.replaceChildren(el("span", {}, text), ...(action ? [button(action.label, () => { box.hidden = true; void action.run(); }, { class: "v-button v-button--quiet" })] : []));
  box.hidden = false;
  noticeTimer = setTimeout(() => { box.hidden = true; }, action ? 8000 : 4000);
}

/** The colors in use, from the browser window, and again whenever they change. */
export function followColors() {
  const owner = browserWindow();
  const source = owner?.document.documentElement;
  if (!source) return;
  const root = document.documentElement;
  const copy = () => {
    for (const name of ["vela-colors", "vela-desktop-palette", "vela-solid"]) {
      if (source.hasAttribute(name)) root.setAttribute(name, source.getAttribute(name)); else root.removeAttribute(name);
    }
    for (const role of ["base", "surface", "raised", "text", "accent"]) {
      const value = source.style.getPropertyValue("--lamplight-" + role);
      if (value) root.style.setProperty("--lamplight-" + role, value); else root.style.removeProperty("--lamplight-" + role);
    }
    root.style.colorScheme = source.style.colorScheme;
  };
  copy();
  const watch = new owner.MutationObserver(copy);
  watch.observe(source, { attributes: true, attributeFilter: ["style", "vela-colors", "vela-desktop-palette", "vela-solid"] });
  window.addEventListener("unload", () => watch.disconnect(), { once: true });
}
/** Runs `run` when a preference in `branch` changes, until the page goes. */
export function watchPref(branch, run) {
  const observer = { observe: () => run() };
  Services.prefs.addObserver(branch, observer);
  window.addEventListener("unload", () => Services.prefs.removeObserver(branch, observer), { once: true });
}
