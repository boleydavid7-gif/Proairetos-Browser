/* The one flyout under the toolbar: browsing spaces, the ProairetOS Hub, Capture, downloads and tabs from other devices.
 * It lies over the page and never moves it, closes on a click elsewhere, on Escape and when its work is done, and holds one
 * page of the browser's own (vela-panel.html) that lives only while it is open.
 */
const PAGE = "chrome://browser/content/vela/vela-panel.html?panel=";
const LEAST = 96;

export class VelaFlyout {
  #window; #panel; #browser = null; #anchor = null;
  /** The last height of each page, so the next opening does not grow while it is watched. */
  #heights = new Map();
  name = null;
  /** What the opener hands the page (the words to capture). */
  data = null;
  /** Opened with the keyboard: only then does the first thing in it show the focus ring at once. */
  byKeyboard = false;

  constructor(window, { xul, cleanup }) {
    this.#window = window;
    this.#panel = xul("panel", { id: "vela-flyout", type: "arrow", role: "dialog", noautofocus: "true" });
    this.#panel.addEventListener("popuphidden", event => { if (event.target === this.#panel) this.#clear(); });
    window.document.getElementById("mainPopupSet").append(this.#panel);
    this.xul = xul;
    cleanup(() => this.#panel.remove());
  }
  get isOpen() { return ["open", "showing"].includes(this.#panel.state); }
  get page() { return this.#browser?.contentDocument ?? null; }

  /** Opens `name` under `anchor`, or closes it when it is the one that is open. */
  toggle(name, anchor, label, data = null) {
    if (this.isOpen && this.name === name) { this.close(); return; }
    this.open(name, anchor, label, data);
  }
  open(name, anchor, label, data = null) {
    if (this.isOpen) this.#panel.hidePopup(false);
    this.#clear();
    this.name = name;
    this.data = data;
    this.#anchor = anchor;
    this.byKeyboard = anchor.matches(":focus-visible");
    this.#panel.setAttribute("aria-label", label);
    this.#panel.setAttribute("vela-page", name);
    this.#browser = this.xul("browser", { disablehistory: "true", disablefullscreen: "true", autoscroll: "false", tooltip: "aHTMLTooltip", "aria-label": label });
    this.#browser.style.height = `${this.#heights.get(name) ?? 240}px`;
    this.#panel.append(this.#browser);
    this.#browser.setAttribute("src", PAGE + name);
    anchor.setAttribute("open", "true");
    anchor.setAttribute("aria-expanded", "true");
    const start = anchor.closest("#vela-tabstrip-lead, #vela-site-button");
    // The command bar stands in the middle of the window, under the toolbar.
    if (name === "commands") {
      const { left, right } = anchor.getBoundingClientRect(), width = parseFloat(this.#window.getComputedStyle(this.#panel).getPropertyValue("--vela-command-width")) || 640;
      this.#panel.openPopup(anchor, { position: "bottomleft topleft", x: Math.round(Math.max(0, (right - left - width) / 2)), y: 0 });
      return;
    }
    this.#panel.openPopup(anchor, { position: start ? "bottomleft topleft" : "bottomright topright" });
  }
  /** The page says how tall it is; it scrolls by itself past most of the window. */
  fit(height) {
    if (!this.#browser) return;
    const most = Math.max(240, Math.min(620, this.#window.innerHeight - 120));
    const next = Math.round(Math.max(LEAST, Math.min(height, most)));
    this.#heights.set(this.name, next);
    if (this.#browser.style.height !== `${next}px`) this.#browser.style.height = `${next}px`;
  }
  focus() { this.#browser?.focus(); }
  close() { if (this.isOpen) this.#panel.hidePopup(); }
  #clear() {
    this.#anchor?.removeAttribute("open");
    this.#anchor?.setAttribute("aria-expanded", "false");
    this.#browser?.remove();
    this.#browser = this.#anchor = this.name = this.data = null;
  }
}
