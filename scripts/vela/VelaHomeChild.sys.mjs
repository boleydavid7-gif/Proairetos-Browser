/* The new tab page's side of VelaHome.sys.mjs: draws the widgets, Continue browsing and another device's
 * tabs after the shortcuts, their switches in Customize, and puts the wallpaper behind the page, with a veil as strong as the picture needs for the page's words to read.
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

const { SKY, APPS } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaArt.sys.mjs", { global: "current" });
const picture = svg => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
/** Capture's kinds, with Today's words. */
const KINDS = [["do", "To do"], ["remember", "Remember"], ["concern", "Concern"], ["idea", "Idea"], ["feeling", "Feeling"], ["grateful", "Grateful"]];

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
    this.#widgets(what.widgets ?? []);
    this.#choices(what.choices ?? []);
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
  /** Cards with their identity, so what has not changed is not drawn again (a word being typed, a box in focus). */
  #cards = new Map();
  #widgets(shown) {
    let section = this.#sections.get("widgets");
    if (!shown.length) { section?.remove(); this.#sections.delete("widgets"); this.#cards.clear(); return; }
    if (!section) {
      section = this.#make("section", { class: "vela-widgets", "aria-label": "Today, from ProairetOS" });
      this.#sections.set("widgets", section);
    }
    for (const id of this.#cards.keys()) if (!shown.some(each => each.id === id)) { this.#cards.get(id).card.remove(); this.#cards.delete(id); }
    shown.forEach(widget => {
      const text = JSON.stringify(widget);
      let held = this.#cards.get(widget.id);
      if (!held) {
        held = { card: this.#make("article", { class: `vela-widget vela-widget--${widget.id}`, "aria-labelledby": `vela-widget-${widget.id}` }), text: "" };
        this.#cards.set(widget.id, held);
      }
      if (held.text !== text) {
        const focused = held.card.contains(this.document.activeElement) ? this.document.activeElement.dataset.id : null;
        held.card.replaceChildren(...this.#card(widget));
        held.text = text;
        if (focused) [...held.card.querySelectorAll("[data-id]")].find(each => each.dataset.id === focused)?.focus();
      }
    });
    // Today's three columns; one with nothing in it is left out.
    const used = [0, 1, 2].filter(column => shown.some(each => each.column === column));
    for (const box of [...section.children]) if (!used.includes(Number(box.dataset.column))) box.remove();
    used.forEach((column, at) => {
      let box = section.children[at];
      if (box?.dataset.column !== String(column)) {
        box = this.#make("div", { "data-column": column });
        section.insertBefore(box, section.children[at] ?? null);
      }
      // Within a column: your day before capture, the to-dos before practices, the weather before what needs attention.
      const order = ["day", "todo", "weather", "capture", "practices", "attention"];
      shown.filter(each => each.column === column).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)).forEach(({ id }, place) => {
        const { card } = this.#cards.get(id);
        if (box.children[place] !== card) box.insertBefore(card, box.children[place] ?? null);
      });
    });
    section.dataset.columns = used.length;
    this.#place();
  }
  #card({ id, title, rows, weather, empty, kinds }) {
    const make = (...parts) => this.#make(...parts);
    const open = (at, add = false) => this.sendAsyncMessage("VelaHome:OpenWidget", { id, at, add });
    const heading = make("h2", { id: `vela-widget-${id}` });
    if (id === "capture") heading.append(title);
    else {
      const button = make("button", { type: "button", "data-id": "head" }, title);
      button.addEventListener("click", () => open(null));
      heading.append(button);
    }
    if (id === "day") heading.append(make("small", {}, new Date().toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })));
    if (id === "capture") return [heading, this.#captureForm(kinds)];
    if (id === "weather" && weather) return [heading, ...this.#weather(weather)];
    if (id === "day" && rows?.length) return [heading, this.#day(rows, open)];
    if (!rows?.length) return [heading, make("p", {}, empty)];
    if (id === "attention") return [heading, this.#attention(rows, open)];
    const shown = rows.slice(0, 8);
    const list = make("ul", {}, ...shown.map((row, at) => {
      if (id === "todo") return make("li", {}, this.#todo(row));
      const line = make("button", { type: "button", "data-id": `row-${at}`, title: row.title }, this.#mark(row.id), make("strong", {}, row.app),
        make("span", { class: "vela-widget__text" }, make("span", {}, row.title)));
      if (Number.isFinite(row.progress)) line.lastChild.append(make("span", { class: "vela-widget__bar", "aria-hidden": "true", style: `--part: ${row.progress}` }));
      line.append(row.time ? make("span", { class: "vela-widget__time" }, row.time) : this.#glyph("chevron"));
      line.addEventListener("click", () => open(at));
      const item = make("li", { class: "vela-practice" }, line);
      if (row.add) {
        const add = make("button", { type: "button", class: "vela-practice__add", "data-id": `add-${at}`, "aria-label": `Add in ${row.app}`, title: `Add in ${row.app}` }, this.#glyph("plus"));
        add.addEventListener("click", () => open(at, true));
        item.append(add);
      }
      return item;
    }));
    if (rows.length === shown.length) return [heading, list];
    const more = make("button", { type: "button", class: "vela-widget__more", "data-id": "more" }, `${rows.length - shown.length} more`);
    more.addEventListener("click", () => open(null));
    return [heading, list, more];
  }
  /** An app's own mark, in the color of the words beside it. */
  #mark(app) {
    const span = this.#make("span", { class: "vela-mark", "aria-hidden": "true" });
    if (APPS[app]) span.style.maskImage = picture(APPS[app].mark);
    else span.hidden = true;
    return span;
  }
  #glyph(name) { return this.#make("span", { class: "vela-glyph", "data-glyph": name, "aria-hidden": "true" }); }
  #sky(sky, day = true, size = 20) {
    return this.#make("img", { src: `data:image/svg+xml,${encodeURIComponent((!day && SKY[`${sky}-night`]) || SKY[sky])}`, alt: "", width: size, height: size });
  }
  #weather({ temp, sky, day, label, place, hours, days }) {
    const make = (...parts) => this.#make(...parts);
    const today = days.find(each => each.when === "Today");
    const parts = [make("div", { class: "vela-weather", title: place }, this.#sky(sky, day, 48), make("div", {}, make("strong", {}, `${temp}°`), make("span", {}, label)),
      ...(today ? [make("span", { class: "vela-weather__range" }, make("small", {}, "H "), `${today.high}°`, make("small", {}, "  L "), `${today.low}°`)] : []))];
    if (hours.length) parts.push(make("h3", {}, "Next hours"), make("ol", { class: "vela-weather__row" }, ...hours.map(each => make("li", {}, make("small", {}, each.when), this.#sky(each.sky, each.day, 24), make("strong", {}, `${each.temp}°`)))));
    if (days.length) parts.push(make("h3", {}, days.length === 1 ? "Today" : `Next ${days.length} days`), make("ol", { class: "vela-weather__row vela-weather__days" }, ...days.map(each => make("li", {}, make("small", {}, each.when), this.#sky(each.sky, true, 32),
      make("span", {}, make("strong", {}, `${each.high}°`), " ", make("small", {}, `${each.low}°`)), ...(each.chance ? [make("small", { class: "vela-weather__chance", title: "Chance of rain or snow" }, `${each.chance}%`)] : [])))));
    return parts;
  }
  /** The day as Today tells it: what is on, the time now, what follows, then tomorrow. */
  #day(rows, open) {
    const make = (...parts) => this.#make(...parts);
    const time = at => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    const now = Date.now(), date = new Date();
    const tomorrow = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
    const list = make("ol", { class: "vela-day" });
    let marked = false, later = false;
    const mark = () => { if (!marked) { marked = true; list.append(make("li", { class: "vela-day__now" }, make("span", {}, `Now · ${time(now)}`))); } };
    rows.forEach((row, at) => {
      if (row.start > now) mark();
      if (row.start >= tomorrow && !later) {
        later = true;
        list.append(make("li", { class: "vela-day__later" }, make("h3", {}, "Tomorrow"), make("small", {}, new Date(row.start).toLocaleDateString(undefined, { month: "short", day: "numeric" }))));
      }
      const line = make("button", { type: "button", "data-id": `row-${at}`, title: row.title }, make("span", { class: "vela-day__time" }, make("span", {}, time(row.start)), make("small", {}, time(row.end))),
        make("span", { class: "vela-widget__text" }, make("span", {}, row.title), ...(APPS[row.app] && row.app !== "proairetos" ? [make("small", {}, APPS[row.app].name)] : [])));
      line.addEventListener("click", () => open(at));
      list.append(make("li", { class: "vela-day__entry" }, line));
    });
    mark();
    return list;
  }
  /** One line an app, opened to what it holds. */
  #unfolded = new Set();
  #attention(rows, open) {
    const make = (...parts) => this.#make(...parts);
    const groups = new Map();
    rows.forEach((row, at) => groups.set(row.id, [...(groups.get(row.id) ?? []), { ...row, at }]));
    return make("div", { class: "vela-attention" }, ...[...groups].map(([app, lines]) => {
      const group = make("details", {}, make("summary", { "data-id": `app-${app}` }, this.#mark(app), make("span", { class: "vela-widget__text" }, make("strong", {}, lines[0].app), make("small", {}, lines[0].title)),
        make("span", { class: "vela-widget__time" }, String(lines.length)), this.#glyph("chevron")),
      make("ul", {}, ...lines.map(row => {
        const line = make("button", { type: "button", "data-id": `row-${row.at}`, title: row.title }, make("span", { class: "vela-widget__text" }, make("span", {}, row.title), ...(row.detail ? [make("small", {}, row.detail)] : [])), this.#glyph("chevron"));
        line.addEventListener("click", () => open(row.at));
        return make("li", {}, line);
      })));
      group.open = this.#unfolded.has(app);
      group.addEventListener("toggle", () => { if (group.open) this.#unfolded.add(app); else this.#unfolded.delete(app); });
      return group;
    }));
  }
  /** One to-do of today, checked off in ProairetOS; the box goes back when that did not happen. */
  #todo({ id, title, done }) {
    const box = this.#make("input", { type: "checkbox", "data-id": id });
    box.checked = done;
    const label = this.#make("label", { class: "vela-todo" }, box, this.#make("span", {}, title));
    box.addEventListener("change", async () => {
      const wanted = box.checked;
      box.disabled = true;
      const why = await this.sendQuery("VelaHome:CheckOff", { id, done: wanted }).catch(() => "no-answer");
      if (!this.document) return;
      box.disabled = false;
      if (!why) return;
      box.checked = !wanted;
      const card = box.closest(".vela-widget");
      card?.querySelector("[role=alert]")?.remove();
      card?.append(this.#make("p", { role: "alert" }, why === "missing" ? "That to-do isn’t on today’s list any more." : "ProairetOS couldn’t change that. Try again."));
    });
    return label;
  }
  #captureForm(kinds) {
    const words = this.#make("input", { type: "text", placeholder: "Capture a thought…", maxlength: 500, "aria-label": "Quick capture", "data-id": "words", autocomplete: "off" });
    const save = this.#make("button", { type: "submit", class: "vela-widget__save" }, "Save");
    const status = this.#make("p", { role: "status", hidden: "" });
    const form = this.#make("form", {}, this.#make("div", {}, words, save), status);
    let kind = null;
    if (kinds) {
      const tiles = KINDS.map(([value, label]) => {
        const tile = this.#make("button", { type: "button", "aria-pressed": "false", "data-id": value }, this.#glyph(value), this.#make("span", {}, label));
        tile.addEventListener("click", () => {
          kind = kind === value ? null : value;
          tiles.forEach((each, at) => each.setAttribute("aria-pressed", String(KINDS[at][0] === kind)));
          words.focus();
        });
        return tile;
      });
      form.append(this.#make("div", { class: "vela-kinds", role: "group", "aria-label": "Kind" }, ...tiles));
    }
    const say = text => { status.textContent = text; status.hidden = !text; };
    words.addEventListener("input", () => say(""));
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const title = words.value.trim();
      if (!title || save.disabled) return;
      save.disabled = true;
      const why = await this.sendQuery("VelaHome:Capture", { title, kind }).catch(() => "no-answer");
      if (!this.document) return;
      save.disabled = false;
      if (!why && words.value.trim() === title) words.value = "";
      say(!why ? (kind === "grateful" ? "Saved to Grateful." : "Saved to Capture.") : why === "locked" ? "Your account is locked in ProairetOS." : "That wasn’t saved. Try again.");
    });
    return form;
  }

  // ---------- Their switches, in Firefox's Customize panel, where its own widgets were ----------
  #offered = [];
  #choices(offered) {
    this.#offered = offered;
    this.#drawChoices();
  }
  #drawChoices() {
    const { document } = this;
    const after = document.querySelector(".customize-menu .settings-toggles");
    let box = document.getElementById("vela-choices");
    if (!after || !this.#offered.length) { box?.remove(); return; }
    if (!box) {
      box = this.#make("div", { id: "vela-choices", role: "group", "aria-labelledby": "vela-choices-title" });
      after.before(box);
    }
    const text = JSON.stringify(this.#offered);
    if (box.dataset.shown === text) return;
    box.dataset.shown = text;
    const held = box.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    box.replaceChildren(this.#make("h2", { id: "vela-choices-title" }, "Widgets from ProairetOS"), ...this.#offered.map(({ id, title, on }) => {
      const input = this.#make("input", { type: "checkbox", role: "switch", "data-id": id });
      input.checked = on;
      input.addEventListener("change", () => this.sendAsyncMessage("VelaHome:Choose", { id, on: input.checked }));
      return this.#make("label", {}, this.#make("span", {}, title), input);
    }));
    if (held) [...box.querySelectorAll("[data-id]")].find(each => each.dataset.id === held)?.focus();
  }

  /** One titled list; `message` is sent with a row's id when it is chosen. */
  #list(id, title, what, message) {
    const { document } = this;
    let section = this.#sections.get(id);
    const held = section?.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    if (!what || !(what.tabs.length || what.session || what.empty)) { section?.remove(); this.#sections.delete(id); return; }
    const rows = what.tabs.map(tab => {
      const icon = tab.icon ? this.#make("img", { src: tab.icon, alt: "", width: 16, height: 16 }) : this.#make("span", { class: "vela-resume__page", "aria-hidden": "true" });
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
    const wanted = ["widgets", "resume", "device"].map(id => this.#sections.get(id)).filter(Boolean);
    const main = document.querySelector("main.newtab-main");
    if (main) {
      this.#drawChoices();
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
