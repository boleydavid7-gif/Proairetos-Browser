/* The new tab page's side of VelaHome.sys.mjs: draws the widgets, Continue browsing and another device's
 * tabs after the shortcuts, their switches in Customize, and puts the wallpaper behind the page, with a veil as strong as the picture needs for the page's words to read.
 */

const channel = value => { const part = value / 255; return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** The least share of the page's color over the picture that keeps `ink` readable (4.5:1) on every one of `spots`, at most a
 * third: more than that hides the picture, and the few words that stand on it have an edge of their own. */
export function veilFor(spots, page, ink) {
  const words = luminance(ink);
  for (let share = 0.08; share < 0.34; share += 0.02) {
    if (spots.every(spot => contrast(luminance(spot.map((value, at) => value * (1 - share) + page[at] * share)), words) >= 4.5)) return share;
  }
  return 0.34;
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
    this.#iconWatch?.disconnect();
  }

  #show(what) {
    if (!what || !this.document) return;
    if (what.layout && !this.#held) this.#layout = what.layout;
    this.#widgets(what.widgets ?? []);
    this.#choices(what.choices ?? []);
    this.#background = what.background ?? null;
    this.#drawBackground();
    this.#keepTime();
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
  #layout = { heights: {}, widths: [1, 1, 1], kept: "" };
  #shown = [];
  #widgets(shown) {
    // Nothing moves under a card that is being dragged; what arrived meanwhile is drawn once it is let go.
    this.#shown = shown;
    if (this.#held) return;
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
        this.#draggable(held.card, widget.id);
      }
      if (held.text !== text) {
        const focused = held.card.contains(this.document.activeElement) ? this.document.activeElement.dataset.id : null;
        const [heading, ...rest] = this.#card(widget);
        held.card.replaceChildren(this.#make("header", {}, heading, this.#more(widget)), this.#make("div", { class: "vela-widget__body" }, ...rest), this.#edge(widget));
        held.text = text;
        if (focused) [...held.card.querySelectorAll("[data-id]")].find(each => each.dataset.id === focused)?.focus();
      }
    });
    this.#arrange(section);
    this.#place();
  }
  /** Puts each card in its column at its height. A column with nothing in it is left out, but while a card is dragged it can go there. */
  #arrange(section = this.#sections.get("widgets"), dragging = false) {
    const shown = this.#shown;
    const used = [0, 1, 2].filter(column => dragging || shown.some(each => each.column === column));
    for (const box of [...section.children]) if (!used.includes(Number(box.dataset.column))) box.remove();
    used.forEach((column, at) => {
      let box = section.children[at];
      if (box?.dataset.column !== String(column)) {
        box = this.#make("div", { "data-column": column }, this.#divider(column));
        section.insertBefore(box, section.children[at] ?? null);
      }
      shown.filter(each => each.column === column).forEach(({ id }, place) => {
        const { card } = this.#cards.get(id);
        if (box.children[place] !== card) box.insertBefore(card, box.children[place] ?? null);
      });
      section.style.setProperty(`--column-${at + 1}`, `${this.#layout.widths[column]}fr`);
    });
    section.dataset.columns = used.length;
    for (const { id } of shown) this.#cards.get(id).card.style.height = this.#layout.heights[id] ? `${this.#layout.heights[id]}px` : "";
  }

  // ---------- Arranging: a card by its title, its height by the edge under it, the columns by the space between them ----------
  /** The Now line and the entries that have ended follow the clock, each minute the page is in view. */
  #clock = 0;
  #keepTime() {
    const { contentWindow: window, document } = this;
    if (this.#clock || !window) return;
    const tick = () => {
      this.#clock = window.setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
      const day = this.#cards.get("day");
      if (!day || document.hidden || this.#held) return;
      day.text = "";
      this.#widgets(this.#shown);
    };
    this.#clock = window.setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { window.clearTimeout(this.#clock); tick(); } });
  }
  /** Asks which of the shortcuts' icons need a plate behind them, once for each picture. */
  #icons = new Map();
  /** The colors in use say light or dark for themselves (VelaPalette.sys.mjs); else the system does. */
  get #dark() {
    const said = this.contentWindow.getComputedStyle(this.document.documentElement).colorScheme;
    return said === "dark" || (said !== "light" && this.contentWindow.matchMedia("(prefers-color-scheme: dark)").matches);
  }
  #lookAtIcons() {
    const { document, contentWindow: window } = this;
    for (const icon of document.querySelectorAll(".top-site-outer .top-site-icon")) {
      const outer = icon.closest(".top-site-outer");
      const source = window.getComputedStyle(icon).backgroundImage.match(/^url\("(.*)"\)$/)?.[1];
      if (!source || outer.velaIcon === source) continue;
      outer.velaIcon = source;
      if (!this.#icons.has(source)) this.#icons.set(source, this.sendQuery("VelaHome:Icon", { source, page: outer.querySelector("a[href]")?.href ?? "" }).catch(() => null));
      void this.#icons.get(source).then(plate => { if (this.document && outer.velaIcon === source) outer.toggleAttribute("vela-plate", plate === (this.#dark ? "dark" : "pale")); });
    }
  }
  /** What is being dragged: `{ end }`. */
  #held = null;
  #tell(change) { this.sendAsyncMessage("VelaHome:Arrange", change); }
  /** Follows the pointer until it is let go, or Escape or leaving the window calls it off. */
  #follow({ move, end }) {
    const { contentWindow: window } = this;
    const stop = done => {
      for (const [name, run] of on) window.removeEventListener(name, run, true);
      this.#held = null;
      end(done);
    };
    const on = [["pointermove", event => (event.buttons & 1 ? move(event) : stop(false))], ["pointerup", () => stop(true)], ["pointercancel", () => stop(false)], ["blur", event => { if (event.target === window) stop(false); }],
      ["keydown", event => { if (event.key === "Escape") { event.preventDefault(); stop(false); } }]];
    for (const [name, run] of on) window.addEventListener(name, run, true);
    this.#held = { stop };
  }
  #draggable(card, id) {
    card.addEventListener("pointerdown", event => {
      if (event.button || event.pointerType === "touch" || this.#held || !event.target.closest("header") || event.target.closest(".vela-more")) return;
      const { contentWindow: window, document } = this;
      const page = at => ({ x: at.clientX + window.scrollX, y: at.clientY + window.scrollY });
      const start = page(event);
      let last = event, lifted = false, frame = 0, target = null, home = null;
      const section = this.#sections.get("widgets");
      const line = this.#make("div", { class: "vela-drop", "aria-hidden": "true" });
      const lift = () => {
        lifted = true;
        const { x, y } = card.getBoundingClientRect();
        this.#arrange(section, true);
        section.classList.add("is-arranging");
        card.classList.add("is-lifted");
        const now = card.getBoundingClientRect();
        home = { x: now.x - x, y: now.y - y };
        section.append(line);
        scroll();
      };
      const draw = () => {
        const at = page(last);
        card.style.translate = `${at.x - start.x - home.x}px ${at.y - start.y - home.y}px`;
        const boxes = [...section.querySelectorAll("[data-column]")];
        const away = box => { const area = box.getBoundingClientRect(); return Math.max(area.left - last.clientX, last.clientX - area.right, 0) * 4 + Math.max(area.top - last.clientY, last.clientY - area.bottom, 0); };
        const box = boxes.reduce((best, each) => (away(each) < away(best) ? each : best));
        const others = [...box.querySelectorAll(".vela-widget")].filter(each => each !== card);
        const across = window.getComputedStyle(box).flexDirection === "row";
        const rtl = window.getComputedStyle(box).direction === "rtl";
        const next = others.find(each => { const area = each.getBoundingClientRect(); return across ? (rtl ? last.clientX > area.x + area.width / 2 : last.clientX < area.x + area.width / 2) : last.clientY < area.y + area.height / 2; });
        target = { box, next: next ?? null };
        const frameBox = section.getBoundingClientRect(), area = box.getBoundingClientRect(), beside = (next ?? others.at(-1))?.getBoundingClientRect();
        const put = (x, y, width, height) => { line.style.translate = `${x - frameBox.x}px ${y - frameBox.y}px`; line.style.width = `${width}px`; line.style.height = `${height}px`; };
        if (across && beside) put(Boolean(next) !== rtl ? beside.left - 8 : beside.right + 5, area.y, 3, beside.height);
        else put(area.x, beside ? (next ? beside.top - 8 : beside.bottom + 5) : area.top, area.width, 3);
      };
      const scroll = () => {
        const edge = 56, speed = last.clientY < edge ? last.clientY - edge : last.clientY > window.innerHeight - edge ? last.clientY - window.innerHeight + edge : 0;
        if (speed) { window.scrollBy({ top: speed / 4, behavior: "instant" }); draw(); }
        frame = window.requestAnimationFrame(scroll);
      };
      this.#follow({
        move: next => {
          last = next;
          if (!lifted && Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY) < 5) return;
          next.preventDefault();
          if (!lifted) { document.getSelection()?.removeAllRanges(); lift(); }
          draw();
        },
        end: done => {
          if (!lifted) return;
          window.cancelAnimationFrame(frame);
          // The press that carried the card is not a click on its title.
          const quiet = click => { click.preventDefault(); click.stopPropagation(); };
          window.addEventListener("click", quiet, { capture: true, once: true });
          window.setTimeout(() => window.removeEventListener("click", quiet, true), 0);
          line.remove();
          section.classList.remove("is-arranging");
          this.#settle(() => {
            card.style.translate = "";
            card.classList.remove("is-lifted");
            if (done && target) this.#move(id, Number(target.box.dataset.column), target.next);
            else this.#widgets(this.#shown);
          });
        },
      });
    });
  }
  /** Moves a card before another (or last) in a column, here at once and in the kept layout. */
  #move(id, column, next) {
    const before = next ? [...this.#cards].find(([, each]) => each.card === next)[0] : null;
    const moved = { ...this.#shown.find(each => each.id === id), column };
    const rest = this.#shown.filter(each => each.id !== id);
    const at = before ? rest.findIndex(each => each.id === before) : rest.length;
    this.#widgets([...rest.slice(0, at), moved, ...rest.slice(at)]);
    this.#tell({ id, column, before });
  }
  /** Runs a change and lets every card slide from where it was. */
  #settle(change) {
    const { contentWindow: window } = this;
    const from = new Map([...this.#cards.values()].map(({ card }) => [card, card.getBoundingClientRect()]));
    change();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const [card, was] of from) {
      if (!card.isConnected) continue;
      const now = card.getBoundingClientRect();
      if (Math.abs(was.x - now.x) < 1 && Math.abs(was.y - now.y) < 1) continue;
      card.animate([{ translate: `${was.x - now.x}px ${was.y - now.y}px` }, { translate: "0 0" }], { duration: 200, easing: "cubic-bezier(.1, .9, .2, 1)" });
    }
  }
  /** The edge under a card: pulled for its height, pressed twice for its own height again. */
  #edge({ id, title }) {
    const edge = this.#make("div", { class: "vela-edge", role: "separator", "aria-orientation": "horizontal", tabindex: 0, "aria-label": `Height of ${title}`, "data-id": "edge" });
    const card = () => this.#cards.get(id).card;
    const set = height => {
      if (height === null) delete this.#layout.heights[id]; else this.#layout.heights[id] = Math.round(Math.min(1200, Math.max(96, height)));
      card().style.height = height === null ? "" : `${this.#layout.heights[id]}px`;
    };
    edge.addEventListener("pointerdown", event => {
      if (event.button || this.#held) return;
      event.preventDefault();
      const was = this.#layout.heights[id] ?? null, height = card().getBoundingClientRect().height, from = event.clientY + this.contentWindow.scrollY;
      let changed = false;
      this.#follow({
        move: next => { const by = next.clientY + this.contentWindow.scrollY - from; if (changed || Math.abs(by) > 2) { changed = true; set(height + by); } },
        end: done => { if (!changed) return; if (done) this.#tell({ id, height: this.#layout.heights[id] }); else set(was); this.#widgets(this.#shown); },
      });
    });
    edge.addEventListener("dblclick", () => { set(null); this.#tell({ id, height: null }); });
    edge.addEventListener("keydown", event => {
      const by = { ArrowUp: -20, ArrowDown: 20 }[event.key];
      if (!by) return;
      event.preventDefault();
      set(card().getBoundingClientRect().height + by);
      this.#tell({ id, height: this.#layout.heights[id] });
    });
    return edge;
  }
  /** The space after a column: pulled to give one side more of the width, pressed twice to even the two. */
  #divider(column) {
    const divider = this.#make("div", { class: "vela-divider", role: "separator", "aria-orientation": "vertical", tabindex: 0, "aria-label": "Column width" });
    const pair = () => { const box = divider.parentElement, next = box.nextElementSibling; return next?.dataset.column ? { box, next, a: column, b: Number(next.dataset.column) } : null; };
    const apply = widths => {
      this.#layout.widths = widths;
      this.#sections.get("widgets").querySelectorAll("[data-column]").forEach((box, at) => this.#sections.get("widgets").style.setProperty(`--column-${at + 1}`, `${widths[box.dataset.column]}fr`));
    };
    const shift = ({ a, b, widths, first, second }, by) => {
      const both = first + second, least = Math.min(220, both / 2);
      const wide = Math.min(both - least, Math.max(least, first + by));
      const next = [...widths], total = widths[a] + widths[b];
      next[a] = total * wide / both;
      next[b] = total - next[a];
      apply(next);
    };
    const from = () => { const two = pair(); return two && { ...two, widths: this.#layout.widths, first: two.box.getBoundingClientRect().width, second: two.next.getBoundingClientRect().width }; };
    const way = () => (this.contentWindow.getComputedStyle(divider).direction === "rtl" ? -1 : 1);
    divider.addEventListener("pointerdown", event => {
      const start = from();
      if (event.button || this.#held || !start) return;
      event.preventDefault();
      this.#follow({
        move: next => shift(start, (next.clientX - event.clientX) * way()),
        end: done => { if (done && this.#layout.widths !== start.widths) this.#tell({ widths: this.#layout.widths }); else if (!done) apply(start.widths); this.#widgets(this.#shown); },
      });
    });
    divider.addEventListener("dblclick", () => {
      const start = from();
      if (!start) return;
      const next = [...start.widths];
      next[start.a] = next[start.b] = (start.widths[start.a] + start.widths[start.b]) / 2;
      apply(next);
      this.#tell({ widths: next });
    });
    divider.addEventListener("keydown", event => {
      const by = { ArrowLeft: -20, ArrowRight: 20 }[event.key], start = from();
      if (!by || !start) return;
      event.preventDefault();
      shift(start, by * way());
      this.#tell({ widths: this.#layout.widths });
    });
    return divider;
  }
  /** A card's own menu: the same moves without dragging, and taking it off. */
  #more({ id, title }) {
    const button = this.#make("button", { type: "button", class: "vela-more", "data-id": "menu", "aria-haspopup": "menu", "aria-expanded": "false", "aria-label": `${title} options`, title: "Options" }, this.#glyph("more"));
    let menu = null;
    const { document } = this;
    const close = (focus = false) => {
      menu?.remove();
      menu = null;
      button.setAttribute("aria-expanded", "false");
      document.removeEventListener("pointerdown", outside, true);
      if (focus) button.focus();
    };
    const outside = event => { if (!menu?.contains(event.target) && !button.contains(event.target)) close(); };
    const items = () => {
      const { column } = this.#shown.find(each => each.id === id);
      const same = this.#shown.filter(each => each.column === column), at = same.findIndex(each => each.id === id);
      const card = one => (one ? this.#cards.get(one.id).card : null);
      const to = (where, next) => () => this.#settle(() => this.#move(id, where, next));
      return [
        at > 0 && ["Move up", to(column, card(same[at - 1]))],
        at < same.length - 1 && ["Move down", to(column, card(same[at + 2]))],
        column > 0 && ["Move left", to(column - 1, null)],
        column < 2 && ["Move right", to(column + 1, null)],
        this.#layout.heights[id] && ["Usual height", () => { delete this.#layout.heights[id]; this.#cards.get(id).card.style.height = ""; this.#tell({ id, height: null }); }],
        ["Remove", () => {
          this.sendAsyncMessage("VelaHome:Choose", { id, on: false });
          this.#undo(`${title} removed`, () => this.sendAsyncMessage("VelaHome:Choose", { id, on: true }));
        }],
      ].filter(Boolean);
    };
    button.addEventListener("click", () => {
      if (menu) { close(); return; }
      menu = this.#make("div", { class: "vela-menu", role: "menu", "aria-label": `${title} options` }, ...items().map(([label, run]) => {
        const item = this.#make("button", { type: "button", role: "menuitem", tabindex: -1 }, label);
        item.addEventListener("click", () => { close(true); run(); if (button.isConnected) button.focus(); });
        return item;
      }));
      menu.addEventListener("keydown", event => {
        const all = [...menu.children], at = all.indexOf(document.activeElement);
        const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key];
        if (next !== undefined) { event.preventDefault(); all[(next + all.length) % all.length].focus(); }
        else if (event.key === "Escape") { event.preventDefault(); close(true); }
        else if (event.key === "Tab") close();
      });
      button.after(menu);
      button.setAttribute("aria-expanded", "true");
      document.addEventListener("pointerdown", outside, true);
      menu.firstElementChild.focus();
    });
    return button;
  }
  /** What was done, with a way back for a few seconds. */
  #undoTimer = 0;
  #undo(words, back) {
    const { document, contentWindow: window } = this;
    document.getElementById("vela-undo")?.remove();
    window.clearTimeout(this.#undoTimer);
    const button = this.#make("button", { type: "button" }, "Undo");
    const bar = this.#make("div", { id: "vela-undo", role: "status" }, this.#make("span", {}, words), button);
    button.addEventListener("click", () => { bar.remove(); back(); });
    document.body.append(bar);
    this.#undoTimer = window.setTimeout(() => bar.remove(), 7000);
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
    rows = rows.filter(row => row.end > now);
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
      list.append(make("li", { class: `vela-day__entry${row.start <= now ? " is-now" : ""}` }, line));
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
      card?.querySelector(".vela-widget__body").append(this.#make("p", { role: "alert" }, why === "missing" ? "That to-do isn’t on today’s list any more." : "ProairetOS couldn’t change that. Try again."));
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

  // ---------- The background, first in Firefox's Customize panel ----------
  /** `{ chosen: "color" | "proairetos" | "picture", proairetos, picture }`, the last two whether each is there to choose. */
  #background = null;
  #drawBackground() {
    const { document } = this;
    const after = document.querySelector(".customize-menu .settings-toggles");
    let box = document.getElementById("vela-background");
    if (!after || !this.#background) { box?.remove(); return; }
    const { chosen, proairetos, picture, waiting } = this.#background;
    if (!box) {
      box = this.#make("div", { id: "vela-background", role: "group", "aria-labelledby": "vela-background-title" });
      (document.getElementById("vela-choices") ?? after).before(box);
    }
    const drawn = Boolean(this.#address);
    const text = JSON.stringify([this.#background, drawn]);
    if (box.dataset.shown === text) return;
    box.dataset.shown = text;
    const held = box.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    const tile = (id, name, glyph) => {
      const button = this.#make("button", { type: "button", "data-id": id, "aria-pressed": String(chosen === id) }, this.#make("span", {}, ...(glyph && !(chosen === id && drawn) ? [this.#glyph(glyph)] : [])), this.#make("span", {}, name));
      button.toggleAttribute("data-has-picture", chosen === id && id !== "color" && drawn);
      button.addEventListener("click", () => this.sendAsyncMessage("VelaHome:Background", { id }));
      return button;
    };
    const tiles = this.#make("div", {}, tile("color", "Color"), ...(proairetos ? [tile("proairetos", "ProairetOS", "desktop")] : []), tile("picture", "Your picture", "picture"));
    box.replaceChildren(this.#make("h2", { id: "vela-background-title" }, "Background"), tiles);
    if (chosen === "picture" && picture) {
      const other = this.#make("button", { type: "button", "data-id": "other" }, "Choose another picture");
      other.addEventListener("click", () => this.sendAsyncMessage("VelaHome:Background", { id: "picture", another: true }));
      box.append(other);
    }
    if (chosen === "proairetos" && !drawn && waiting) box.append(this.#make("p", { role: "status" }, "Waiting for ProairetOS’s wallpaper."));
    if (held) [...box.querySelectorAll("[data-id]")].find(each => each.dataset.id === held)?.focus();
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
    const { kept } = this.#layout;
    const text = JSON.stringify([this.#offered, Boolean(kept)]);
    if (box.dataset.shown === text) return;
    box.dataset.shown = text;
    const held = box.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    box.replaceChildren(this.#make("h2", { id: "vela-choices-title" }, "Widgets from ProairetOS"), ...this.#offered.map(({ id, title, on }) => {
      const input = this.#make("input", { type: "checkbox", role: "switch", "data-id": id });
      input.checked = on;
      input.addEventListener("change", () => this.sendAsyncMessage("VelaHome:Choose", { id, on: input.checked }));
      return this.#make("label", {}, this.#make("span", {}, title), input);
    }));
    if (kept) {
      const usual = this.#make("button", { type: "button", "data-id": "usual" }, "Usual layout");
      usual.addEventListener("click", () => {
        const { kept: was } = this.#layout;
        this.#tell({ kept: "" });
        this.#undo("Usual layout restored", () => this.#tell({ kept: was }));
      });
      box.append(usual);
    }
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
    const main = document.querySelector(".content-main > .content");
    if (main) {
      this.#drawChoices();
      this.#drawBackground();
      this.#watchIcons(main);
      wanted.forEach((section, at) => { if (!section.isConnected || (at && wanted[at - 1].nextElementSibling !== section)) (at ? wanted[at - 1].after(section) : main.append(section)); });
      return;
    }
    if (this.#wait) return;
    this.#wait = new this.contentWindow.MutationObserver(() => {
      if (!document.querySelector(".content-main > .content")) return;
      this.#wait.disconnect();
      this.#wait = null;
      this.#place();
    });
    this.#wait.observe(document.getElementById("root"), { childList: true, subtree: true });
  }

  #iconWatch = null;
  #watchIcons(main) {
    if (this.#iconWatch) return;
    let soon = 0;
    this.#iconWatch = new this.contentWindow.MutationObserver(() => { soon ||= this.contentWindow.setTimeout(() => { soon = 0; if (this.document) this.#lookAtIcons(); }, 120); });
    this.#iconWatch.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
    this.#lookAtIcons();
  }

  async #wallpaper(picture) {
    const { document, contentWindow: window } = this;
    const root = document?.documentElement;
    // The tab went on to another page while the wallpaper was asked for.
    if (!root) return;
    if (!picture) {
      if (this.#address) window.URL.revokeObjectURL(this.#address);
      this.#address = null;
      this.#shownAt = 0;
      this.#veil = null;
      root.removeAttribute("vela-wallpaper");
      root.style.removeProperty("--vela-wallpaper");
      this.#drawBackground();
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
    this.#drawBackground();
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
