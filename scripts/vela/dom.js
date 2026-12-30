/* Small helpers for Vela's own pages (about:vela and what the flyout shows). */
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
/** The window around this page (the browser window for a tab or the flyout). */
export const browserWindow = () => window.browsingContext.topChromeWindow;

export const number = value => new Intl.NumberFormat().format(value);
const { DownloadUtils } = ChromeUtils.importESModule("resource://gre/modules/DownloadUtils.sys.mjs");
/** A size as the browser itself writes it ("2.4 MB"). */
export const size = bytes => DownloadUtils.convertByteUnits(bytes).join(" ");

/** One question before something that cannot be taken back. Starts on Cancel. */
export function ask(from, words, action, run) {
  const dialog = el("dialog", { class: "v-dialog", "aria-label": words, onclose: () => { dialog.remove(); from.focus(); } }, el("p", {}, words),
    el("div", { class: "v-actions" }, button("Cancel", () => dialog.close(), { autofocus: true }),
      button(action, () => { dialog.close(); void run(); }, { class: "v-button v-button--danger" })));
  document.body.append(dialog);
  dialog.showModal();
}
/** Up and Down go between a list's rows, Right and Left along one row's own buttons. */
export function listKeys(list) {
  list.addEventListener("keydown", event => {
    const row = event.target.closest?.(".v-item");
    if (!row || event.target.matches("input") || event.altKey || event.ctrlKey || event.metaKey) return;
    const rows = [...list.querySelectorAll(".v-item")];
    const to = { ArrowDown: rows.indexOf(row) + 1, ArrowUp: rows.indexOf(row) - 1, Home: 0, End: rows.length - 1 }[event.key];
    let next = to === undefined ? null : rows[to]?.querySelector("button:not(:disabled)");
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      const buttons = [...row.querySelectorAll("button:not(:disabled)")];
      next = buttons[buttons.indexOf(event.target.closest("button")) + ((event.key === "ArrowRight") === (getComputedStyle(row).direction === "ltr") ? 1 : -1)];
    }
    if (!next) return;
    event.preventDefault();
    next.focus();
  });
}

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
  const { mirrorColors } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaPalette.sys.mjs");
  window.addEventListener("unload", mirrorColors(browserWindow(), document.documentElement), { once: true });
}
/** Runs `run` when a preference in `branch` changes, until the page goes. */
export function watchPref(branch, run) {
  const observer = { observe: () => run() };
  Services.prefs.addObserver(branch, observer);
  window.addEventListener("unload", () => Services.prefs.removeObserver(branch, observer), { once: true });
}
