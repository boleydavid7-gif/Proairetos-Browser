/* Reading list and notes (VelaReading.sys.mjs), under the toolbar. */
import { el, icon, button, iconButton, browserWindow, say, listKeys } from "chrome://browser/content/vela/dom.js";
const { VelaReading } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaReading.sys.mjs");
const STATES = { locked: "Your account is locked in ProairetOS.", "signed-out": "Sign in to ProairetOS to sync with Mneme.", "no-mneme": "Add Mneme in ProairetOS to sync.", older: "This version of ProairetOS can’t sync these yet.", elsewhere: "Syncs in a ProairetOS session.", waiting: "Waiting for ProairetOS.", full: "There isn’t enough room on this device to sync." };
const host = url => URL.parse(url)?.host.replace(/^www\./, "") ?? "";
const when = time => new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(time);

export async function reading(panel, { onClose }) {
  const owner = browserWindow(), flyout = owner.velaFlyout;
  await VelaReading.ready();
  let tab = flyout.data?.tab ?? "unread", editing = null;
  const body = el("div", {}), state = el("p", { class: "v-status", role: "status" });
  const TABS = [["unread", "To read"], ["read", "Read"], ["notes", "Notes"]];
  const tabs = el("div", { class: "v-segments v-segments--wide v-segments--panel", role: "radiogroup", "aria-label": "Show" }, ...TABS.map(([id, label]) => el("label", {},
    el("input", { type: "radio", name: "shown", checked: id === tab, onchange: () => { tab = id; editing = null; draw(); } }), el("span", {}, label))));
  const open = url => { flyout.close(); owner.gBrowser.selectedTab = owner.gBrowser.addTab(url, { triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({}) }); };
  const remove = async entry => { const back = await VelaReading.remove(entry.id); say(`${entry.title || "Note"} removed.`, { label: "Undo", run: back }); };
  const item = (entry, mark, detail, run, ...actions) => el("li", { class: "v-item", "data-key": entry.id },
    el("button", { type: "button", class: "v-item__open", title: entry.title || null, onclick: run }, icon(mark), el("span", { class: "v-item__text" }, el("span", {}, entry.title || entry.note.trim().split("\n")[0]), el("small", {}, detail))),
    el("span", { class: "v-item__actions" }, ...actions, iconButton("trash", `Remove ${entry.title || "note"}`, () => void remove(entry), { title: "Remove" })));
  const list = rows => { const box = el("ul", { class: "v-list" }, ...rows); listKeys(box); return box; };

  async function pages(read) {
    const entries = VelaReading.list("page").filter(each => Boolean(each.readAt) === read);
    const kept = await Promise.all(entries.map(each => VelaReading.hasWords(each.id)));
    const page = VelaReading.pageIn(owner), saved = page && VelaReading.at(page.url);
    return [
      entries.length ? list(entries.map((entry, at) => item(entry, "page", [host(entry.url), when(entry.addedAt)].join(", "), () => open(entry.url),
        kept[at] && iconButton("read", `Read the saved text of ${entry.title}`, () => { flyout.close(); owner.velaSettings(`read/${entry.id}`); }, { title: "Read saved text" }),
        iconButton(read ? "undo" : "check", read ? `Move ${entry.title} to To read` : `Mark ${entry.title} read`, () => void VelaReading.change(entry.id, { readAt: read ? 0 : Date.now() }), { title: read ? "Move to To read" : "Mark read" }))))
        : el("p", { class: "v-empty" }, read ? "No pages read." : "No pages to read."),
      !read && page && (!saved || saved.readAt) && el("div", { class: "v-foot" }, button("Save this page", () => void owner.velaRead(), { class: "v-button v-button--main" })),
    ];
  }
  function notes() {
    const entries = VelaReading.list("note");
    return [
      entries.length ? list(entries.map(entry => item(entry, "note", [entry.url && host(entry.url), when(entry.updatedAt)].filter(Boolean).join(", "), () => { if (entry.long) { flyout.close(); owner.velaOpen(`https://proairetos.com/mneme/?open=note:vela-${entry.id}`); return; } editing = entry.id; draw(); },
        entry.url && iconButton("open-out", `Open ${host(entry.url)}`, () => open(entry.url), { title: "Open page" })))) : el("p", { class: "v-empty" }, "No notes."),
      el("div", { class: "v-foot" }, button("New note", () => { editing = "new"; draw(); }, { class: "v-button v-button--main" })),
    ];
  }
  function form() {
    const entry = editing === "new" ? null : VelaReading.of(editing);
    const page = !entry && VelaReading.pageIn(owner);
    const title = el("input", { class: "v-search", id: "note-title", maxlength: 300, value: entry?.title ?? "" });
    const words = el("textarea", { class: "v-search v-words", id: "note-words", rows: 7, maxlength: 20000 });
    words.value = entry?.note ?? "";
    const link = page && el("input", { type: "checkbox", checked: false });
    const keep = async () => {
      if (!title.value.trim() && !words.value.trim()) { words.focus(); return; }
      const value = { title: title.value, note: words.value };
      const done = entry ? await VelaReading.change(entry.id, value) : await VelaReading.write({ ...value, url: link?.checked ? page.url : null });
      if (!done) { say("Couldn’t save that. Try again."); return; }
      editing = null;
      draw();
    };
    queueMicrotask(() => words.focus());
    return el("form", { class: "v-form", onsubmit: event => { event.preventDefault(); void keep(); }, onkeydown: event => {
      if (event.key === "Escape") { event.preventDefault(); editing = null; draw(); }
      if (event.key === "Enter" && event.ctrlKey) { event.preventDefault(); void keep(); }
    } },
      el("div", { class: "v-label" }, el("label", { for: "note-title" }, "Title (optional)"), title),
      el("div", { class: "v-label" }, el("label", { for: "note-words" }, "Note"), words),
      link && el("label", { class: "v-check" }, link, `Link to ${host(page.url)}`),
      entry?.url && el("small", { class: "v-quiet" }, host(entry.url)),
      el("div", { class: "v-actions" }, button("Cancel", () => { editing = null; draw(); }), el("button", { type: "submit", class: "v-button v-button--main" }, "Save")));
  }
  let turn = 0;
  async function draw() {
    const mine = (turn += 1);
    const held = body.contains(document.activeElement) ? document.activeElement.closest("[data-key]")?.dataset.key : null;
    const parts = editing ? [form()] : tab === "notes" ? notes() : await pages(tab === "read");
    if (mine !== turn) return;
    tabs.hidden = Boolean(editing);
    body.replaceChildren(...parts.filter(Boolean));
    const { on, state: now } = VelaReading.status;
    state.textContent = on ? STATES[now] ?? "" : "";
    if (held) [...body.querySelectorAll("[data-key]")].find(each => each.dataset.key === held)?.querySelector("button")?.focus();
  }
  if (flyout.data?.note) { tab = "notes"; tabs.querySelectorAll("input")[2].checked = true; editing = "new"; }
  panel.append(tabs, body, state);
  await draw();
  // Not while something is being written.
  onClose(VelaReading.onChange(() => { if (!editing) void draw(); }));
}
