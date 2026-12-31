/* The reading list and the notes written in Vela. Both are kept in this profile (vela-reading.json) and work without an
 * account. Turned on in Vela settings (vela.reading.sync), each is also a note of the person's own in Mneme: ProairetOS puts
 * them there, and Mneme's records are sealed with the account's key before they leave a device. The two programs meet in
 * their shared folder: `want-reading` is there while this is on, reading.json is what Mneme holds of these notes (and no
 * other), and each change goes over as an ask (VelaHub.ask). Nothing comes from a private window.
 *
 * A page's words, for reading without a connection, are kept as plain text on this device only (vela-reading/<id>.json).
 */
import { clearInterval, setInterval } from "resource://gre/modules/Timer.sys.mjs";
const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  PrivateBrowsingUtils: "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
  VelaBridge: "chrome://browser/content/vela/VelaBridge.sys.mjs",
  VelaHub: "chrome://browser/content/vela/VelaHub.sys.mjs",
});
const SYNC = "vela.reading.sync";
const ID = /^[0-9a-f]{32}$/, ACCOUNT = /^[0-9a-f]{32}$/;
const MOST = 1000, MOST_WORDS = 20000, MOST_TEXT = 600000;
const LOOK_MS = 4000;
const file = () => PathUtils.join(PathUtils.profileDir, "vela-reading.json");
const textFile = id => PathUtils.join(PathUtils.profileDir, "vela-reading", `${id}.json`);

/** A page's address without its sign-in or its place in the page, or null when it is not a site's. */
export function readingAddress(value) {
  const url = URL.parse(String(value ?? ""));
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.href.length > 2048) return null;
  if (!/^#!?\//.test(url.hash)) url.hash = "";
  return url.href;
}
const line = (value, most) => (typeof value === "string" ? value.replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim().slice(0, most) : "");
const moment = value => (Number.isFinite(value) && value > 0 && value < 1e14 ? Math.round(value) : 0);
/** An entry as it may be kept, or null. `url` and `kind: "page"` make it a page to read; the rest are notes. */
function clean(value) {
  if (!ID.test(value?.id ?? "")) return null;
  const url = value.url ? readingAddress(value.url) : null;
  const kind = value.kind === "page" && url ? "page" : "note";
  const note = typeof value.note === "string" ? value.note.replace(/\u0000/g, "").slice(0, MOST_WORDS) : "";
  const title = line(value.title, 300) || (url ? URL.parse(url).host : "");
  const updatedAt = moment(value.updatedAt);
  if (!updatedAt || (!title && !note.trim())) return null;
  return { id: value.id, kind, url, title, note, addedAt: moment(value.addedAt) || updatedAt, readAt: kind === "page" ? moment(value.readAt) : 0, updatedAt, ...(value.long === true ? { long: true } : {}) };
}

/** id → an entry with what this device knows of it: `account` it was put in, `dirty` when that is behind, `sentAt`, `gone`. */
const all = new Map();
let read = null, saving = Promise.resolve();
const listeners = new Set();
const told = () => { for (const each of [...listeners]) try { each(); } catch (error) { console.error(error); } };
function keep() {
  saving = saving.then(() => IOUtils.writeJSON(file(), { format: 1, account, entries: [...all.values()] }, { tmpPath: file() + ".tmp" }))
    .catch(error => console.error("Vela: the reading list could not be kept", error));
  told();
  return saving;
}
let account = "", state = "off", timer = 0, seen = 0, running = null, again = false;
const on = () => Services.prefs.getBoolPref(SYNC, false);
/** Entries of another account stay where they are and are not shown. */
const mine = entry => !entry.gone && (!entry.account || !account || entry.account === account);

async function ask(entry) {
  const { id, kind, url, title, note, addedAt, readAt, updatedAt } = entry;
  const why = await lazy.VelaHub.ask(entry.gone ? { what: "reading", remove: id } : { what: "reading", put: { id, kind, url, title, note, addedAt, readAt, updatedAt } }, 15000);
  if (why) { state = why === "locked" ? "locked" : why === "full" ? "full" : "waiting"; return false; }
  return true;
}
/** One pass: what Mneme has against what is here. The later change of the two is kept. */
async function pass() {
  if (!on() || !lazy.VelaBridge.app) { state = on() ? "elsewhere" : "off"; return; }
  await lazy.VelaBridge.want("want-reading", true);
  const { can } = await lazy.VelaBridge.about();
  if (!can.includes("reading")) { state = "older"; return; }
  const there = await lazy.VelaBridge.readShared("reading.json", 12 * 1024 * 1024);
  if (there?.format !== 1) { state = "waiting"; return; }
  if (there.state !== "ready" || !ACCOUNT.test(there.account ?? "") || !Array.isArray(there.entries)) { state = ["locked", "signed-out", "no-mneme"].includes(there.state) ? there.state : "waiting"; return; }
  account = there.account;
  state = "ready";
  const held = new Map(there.entries.slice(0, MOST * 2).map(clean).filter(Boolean).map(each => [each.id, each]));
  let changed = false;
  for (const entry of [...all.values()]) {
    if (entry.account && entry.account !== account) continue;
    const other = held.get(entry.id);
    held.delete(entry.id);
    if (entry.gone) {
      if (!other) { all.delete(entry.id); changed = true; }
      else if (other.updatedAt > entry.gone) { all.set(entry.id, { ...other, account }); changed = true; }
      else if (!(await ask(entry))) return changed && keep();
      continue;
    }
    if (other && !(entry.dirty && entry.updatedAt > other.updatedAt)) {
      if (entry.dirty || entry.updatedAt !== other.updatedAt || entry.account !== account) { all.set(entry.id, { ...other, account }); changed = true; }
      continue;
    }
    if (!other && entry.account && !entry.dirty) {
      // Gone from Mneme. A list written before this one was put there says nothing about it yet.
      if (there.at > (entry.sentAt ?? 0)) { all.delete(entry.id); changed = true; }
      continue;
    }
    if (!(await ask(entry))) return changed && keep();
    // Changed again while it was on its way: it goes once more.
    const now = all.get(entry.id);
    if (now && !now.gone) all.set(entry.id, { ...now, account, dirty: now.updatedAt !== entry.updatedAt, sentAt: Date.now() });
    changed = true;
  }
  for (const other of held.values()) { all.set(other.id, { ...other, account }); changed = true; }
  if (changed) await keep();
}
function together() {
  if (running) { again = true; return running; }
  running = VelaReading.ready().then(pass).catch(error => { state = "waiting"; console.warn("Vela: the reading list could not be put together with Mneme", error); })
    .then(() => { running = null; told(); if (again) { again = false; void together(); } });
  return running;
}
async function look() {
  const at = await lazy.VelaBridge.changedAt("reading.json");
  if (at !== seen || state !== "ready") { seen = at; await together(); }
}
function follow() {
  clearInterval(timer);
  timer = 0;
  if (!on()) { void lazy.VelaBridge.want("want-reading", false); state = "off"; told(); return; }
  if (lazy.VelaBridge.app) timer = setInterval(() => void look(), LOOK_MS);
  void together();
}
/** Saved words whose page is long gone from the list, a month after they were kept. */
async function sweep() {
  const folder = PathUtils.join(PathUtils.profileDir, "vela-reading");
  for (const path of await IOUtils.getChildren(folder, { ignoreAbsent: true })) {
    const id = PathUtils.filename(path).replace(/\.json$/, "");
    if (!all.has(id) && Date.now() - (await IOUtils.stat(path)).lastModified > 30 * 86400000) await IOUtils.remove(path, { ignoreAbsent: true });
  }
}
async function dropText(id) { await IOUtils.remove(textFile(id), { ignoreAbsent: true }).catch(() => {}); }

export const VelaReading = {
  ready() {
    return read ??= IOUtils.readJSON(file()).catch(() => null).then(value => {
      if (value?.format !== 1 || !Array.isArray(value.entries)) return;
      account = ACCOUNT.test(value.account ?? "") ? value.account : "";
      for (const each of value.entries) {
        const kept = ID.test(each?.id ?? "") && Number.isFinite(each.gone) ? { id: each.id, gone: each.gone } : clean(each);
        if (kept) all.set(kept.id, { ...kept, account: ACCOUNT.test(each.account ?? "") ? each.account : undefined, dirty: each.dirty === true, sentAt: moment(each.sentAt) });
      }
    });
  },
  start() {
    if (this._started) return;
    this._started = true;
    ChromeUtils.registerWindowActor("VelaArticle", {
      child: { esModuleURI: "chrome://browser/content/vela/VelaArticleChild.sys.mjs" },
      remoteTypes: ["web"], safeForUntrustedWebProcess: true,
    });
    Services.prefs.addObserver(SYNC, follow);
    follow();
    void this.ready().then(sweep).catch(() => {});
  },
  onChange(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  get status() { return { on: on(), state }; },
  /** Pages to read or read, newest first; notes by when they were last changed. */
  list(kind) {
    return [...all.values()].filter(each => mine(each) && each.kind === kind).sort((a, b) => (kind === "page" ? b.addedAt - a.addedAt : b.updatedAt - a.updatedAt));
  },
  of(id) { const entry = all.get(id); return entry && mine(entry) ? entry : null; },
  /** The page's own entry, when it is in the list. */
  at(address) { const url = readingAddress(address); return url ? this.list("page").find(each => each.url === url) ?? null : null; },

  /** The page in view as `{ url, title, browser }`, or null: never in a private window. */
  pageIn(window) {
    if (lazy.PrivateBrowsingUtils.isWindowPrivate(window)) return null;
    const browser = window.gBrowser.selectedBrowser;
    let spec = browser.currentURI?.spec ?? "";
    if (spec.startsWith("about:reader?")) spec = new URLSearchParams(spec.slice("about:reader?".length)).get("url") ?? "";
    const url = readingAddress(spec);
    return url ? { url, title: browser.contentTitle || URL.parse(url).host, browser } : null;
  },
  /** Saves the page in view and, where it reads as an article, its words for reading without a connection. */
  async savePage(window) {
    const page = this.pageIn(window);
    if (!page) return null;
    const known = this.at(page.url), id = await this.save(page);
    if (!id) return null;
    if (!(await this.hasWords(id)) && !page.browser.currentURI.spec.startsWith("about:")) {
      const words = await page.browser.browsingContext.currentWindowGlobal?.getActor("VelaArticle").sendQuery("words").catch(() => null);
      if (words) await this.keepWords(id, words);
    }
    return { id, title: page.title, known: Boolean(known && !known.readAt) };
  },

  /** Puts a page in the list, or puts a read one back to be read. Null when it is not a page that can be. */
  async save({ url, title }) {
    await this.ready();
    const address = readingAddress(url);
    if (!address) return null;
    const known = this.at(address);
    if (known) { if (known.readAt) await this.change(known.id, { readAt: 0 }); return known.id; }
    if (all.size >= MOST) return null;
    return this._put({ kind: "page", url: address, title, note: "" });
  },
  async write({ title = "", note = "", url = null }) {
    await this.ready();
    return all.size >= MOST ? null : this._put({ kind: "note", url, title, note });
  },
  async _put(value) {
    const now = Date.now(), entry = clean({ id: lazy.VelaHub.newToken(), addedAt: now, updatedAt: now, ...value });
    if (!entry) return null;
    all.set(entry.id, { ...entry, dirty: true });
    await keep();
    if (on()) void together();
    return entry.id;
  },
  async change(id, patch) {
    await this.ready();
    const entry = this.of(id);
    // Its words are only partly here: they are changed in Mneme.
    if (entry?.long && "note" in patch) return false;
    const next = entry && clean({ ...entry, ...patch, id, updatedAt: Math.max(Date.now(), entry.updatedAt + 1) });
    if (!next) return false;
    all.set(id, { ...entry, ...next, dirty: true });
    await keep();
    if (on()) void together();
    return true;
  },
  /** Takes one away and gives back what puts it there again. */
  async remove(id) {
    await this.ready();
    const entry = this.of(id);
    if (!entry) return async () => {};
    const words = await this.words(id);
    if (entry.account || on()) all.set(id, { id, gone: Date.now(), account: entry.account }); else all.delete(id);
    await dropText(id);
    await keep();
    if (on()) void together();
    return async () => {
      all.set(id, { ...entry, updatedAt: Date.now(), dirty: true });
      if (words) await this.keepWords(id, words);
      await keep();
      if (on()) void together();
    };
  },

  // ---------- A page's words, on this device only ----------
  /** `{ title, by, parts: [{ kind: "h" | "p" | "li" | "pre", text }] }`, never markup. */
  async keepWords(id, value) {
    if (!this.of(id) || !Array.isArray(value?.parts)) return false;
    let room = MOST_TEXT;
    const parts = [];
    for (const part of value.parts.slice(0, 5000)) {
      const text = typeof part?.text === "string" ? part.text.slice(0, room) : "";
      if (!text.trim() || !["h", "p", "li", "pre"].includes(part.kind)) continue;
      parts.push({ kind: part.kind, text });
      if ((room -= text.length) <= 0) break;
    }
    if (!parts.length) return false;
    await IOUtils.makeDirectory(PathUtils.parent(textFile(id)), { ignoreExisting: true, permissions: 0o700 });
    await IOUtils.writeJSON(textFile(id), { format: 1, title: line(value.title, 300), by: line(value.by, 200), parts }, { tmpPath: textFile(id) + ".tmp" });
    told();
    return true;
  },
  async words(id) {
    if (!ID.test(id)) return null;
    const value = await IOUtils.readJSON(textFile(id)).catch(() => null);
    return value?.format === 1 && Array.isArray(value.parts) ? value : null;
  },
  hasWords(id) { return IOUtils.exists(textFile(id)).catch(() => false); },
};
