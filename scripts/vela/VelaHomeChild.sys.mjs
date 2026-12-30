/* The new tab page's side of VelaHome.sys.mjs: draws what is coming up, Continue browsing and another device's
 * tabs after the shortcuts, and puts the wallpaper behind
 * the page, with a veil as strong as the picture needs for the page's words to read.
 */

const channel = value => { const part = value / 255; return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** The least share of the page's color over the picture that keeps `ink` readable (4.5:1) on every one of `spots`. */
export function veilFor(spots, page, ink) {
  const words = luminance(ink);
  for (let share = 0.24; share < 0.92; share += 0.04) {
    if (spots.every(spot => contrast(luminance(spot.map((value, at) => value * (1 - share) + page[at] * share)), words) >= 4.5)) return share;
  }
  return 0.92;
}

export class VelaHomeChild extends JSWindowActorChild {
  #sections = new Map();
  #address = null;
  #shownAt = 0;
  #wait = null;
  #scheme = null;
  /** Works the veil out again for the colors in use. */
  #veil = null;

  async handleEvent(event) {
    if (event.type !== "DOMContentLoaded" || event.target !== this.document) return;
    this.#show(await this.sendQuery("VelaHome:Read").catch(() => null));
  }
  receiveMessage({ name, data }) { if (name === "VelaHome:Show") this.#show(data); }
  didDestroy() {
    this.#wait?.disconnect();
    this.#scheme?.disconnect();
  }

  #show(what) {
    if (!what || !this.document) return;
    this.#list("next", "Coming up", what.next, "VelaHome:OpenNext");
    this.#list("resume", "Continue browsing", what.resume, "VelaHome:Reopen");
    this.#list("device", what.device ? `From ${what.device.name}` : "", what.device, "VelaHome:OpenDevice");
    void this.#wallpaper(what.wallpaper);
  }

  #make(tag, props = {}, ...children) {
    const element = this.document.createElement(tag);
    for (const [name, value] of Object.entries(props)) if (value !== null) element.setAttribute(name, value);
    element.append(...children);
    return element;
  }
  /** One titled list; `message` is sent with a row's id when it is chosen. */
  #list(id, title, what, message) {
    const { document } = this;
    let section = this.#sections.get(id);
    const held = section?.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    if (!what || !(what.tabs.length || what.session || what.empty)) { section?.remove(); this.#sections.delete(id); return; }
    const rows = what.tabs.map(tab => {
      const icon = id === "next" ? "" : tab.icon ? this.#make("img", { src: tab.icon, alt: "", width: 16, height: 16 }) : this.#make("span", { class: "vela-resume__page", "aria-hidden": "true" });
      const button = this.#make("button", { type: "button", "data-id": tab.id, title: tab.title }, icon,
        this.#make("span", { class: "vela-resume__title" }, tab.title), this.#make("span", { class: "vela-resume__host" }, tab.host));
      button.addEventListener("click", () => this.sendAsyncMessage(message, { id: tab.id }));
      return this.#make("li", {}, button);
    });
    const heading = this.#make("h2", { id: `vela-${id}` }, title);
    const parts = [this.#make("div", { class: "vela-resume__head" }, heading)];
    if (what.session) {
      const restore = this.#make("button", { type: "button", class: "vela-resume__restore", "data-id": "session" }, "Restore last session");
      restore.addEventListener("click", () => this.sendAsyncMessage("VelaHome:RestoreSession"));
      parts[0].append(restore);
    }
    if (rows.length) parts.push(this.#make("ul", {}, ...rows));
    else if (what.empty) parts.push(this.#make("p", {}, what.empty));
    section ??= this.#make("section", { class: `vela-resume vela-resume--${id}`, "aria-labelledby": `vela-${id}` });
    this.#sections.set(id, section);
    section.replaceChildren(...parts);
    if (held) [...section.querySelectorAll("[data-id]")].find(each => each.dataset.id === held)?.focus();
    this.#place();
  }
  /** After the shortcuts, in Firefox's own main part, once it has drawn it. */
  #place() {
    const { document } = this;
    // Always in this order, whichever arrived first.
    const wanted = ["next", "resume", "device"].map(id => this.#sections.get(id)).filter(Boolean);
    const main = document.querySelector("main.newtab-main");
    if (main) {
      wanted.forEach((section, at) => { if (!section.isConnected || (at && wanted[at - 1].nextElementSibling !== section)) (at ? wanted[at - 1].after(section) : main.append(section)); });
      return;
    }
    if (this.#wait) return;
    this.#wait = new this.contentWindow.MutationObserver(() => {
      if (!document.querySelector("main.newtab-main")) return;
      this.#wait.disconnect();
      this.#wait = null;
      this.#place();
    });
    this.#wait.observe(document.getElementById("root"), { childList: true, subtree: true });
  }

  async #wallpaper(picture) {
    const { document, contentWindow: window } = this;
    const root = document.documentElement;
    if (!picture) {
      if (this.#address) window.URL.revokeObjectURL(this.#address);
      this.#address = null;
      this.#shownAt = 0;
      this.#veil = null;
      root.removeAttribute("vela-wallpaper");
      root.style.removeProperty("--vela-wallpaper");
      return;
    }
    if (!picture.bytes || picture.at === this.#shownAt) { this.#veil?.(); return; }
    this.#shownAt = picture.at;
    const blob = new window.Blob([Cu.cloneInto(picture.bytes, window)], { type: "image/jpeg" });
    const bitmap = await window.createImageBitmap(blob).catch(() => null);
    if (!bitmap || !this.document || picture.at !== this.#shownAt) return;
    // The picture's brightness in 16 by 9 spots, each one's mean color.
    const canvas = new window.OffscreenCanvas(16, 9);
    const draw = canvas.getContext("2d", { willReadFrequently: true });
    draw.imageSmoothingQuality = "high";
    draw.drawImage(bitmap, 0, 0, 16, 9);
    bitmap.close();
    const { data } = draw.getImageData(0, 0, 16, 9);
    const spots = Array.from({ length: 144 }, (_, at) => [data[at * 4], data[at * 4 + 1], data[at * 4 + 2]]);
    const veil = () => {
      const color = name => {
        const probe = new window.OffscreenCanvas(1, 1).getContext("2d");
        const sample = document.body.appendChild(document.createElement("i"));
        sample.style.color = `var(${name})`;
        probe.fillStyle = window.getComputedStyle(sample).color;
        sample.remove();
        probe.fillRect(0, 0, 1, 1);
        return [...probe.getImageData(0, 0, 1, 1).data.slice(0, 3)];
      };
      root.style.setProperty("--vela-veil", `${Math.round(veilFor(spots, color("--vela-window"), color("--vela-muted")) * 100)}%`);
    };
    const old = this.#address;
    this.#address = window.URL.createObjectURL(blob);
    root.style.setProperty("--vela-wallpaper", `url("${this.#address}")`);
    root.setAttribute("vela-wallpaper", "true");
    if (old) window.URL.revokeObjectURL(old);
    veil();
    // Light, dark and the palette change with the browser.
    if (!this.#scheme) {
      const query = window.matchMedia("(prefers-color-scheme: dark)");
      const again = () => this.#veil?.();
      query.addEventListener("change", again);
      this.#scheme = { disconnect: () => query.removeEventListener("change", again) };
    }
    this.#veil = veil;
  }
}
