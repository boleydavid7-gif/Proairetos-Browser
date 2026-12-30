/* What a browsing space keeps besides its tabs: a note, saved websites, captures made in it and files. Everything is a
 * reference: a website by its address, a capture by its id in Proairetos (the words stay there), a file by where it is on
 * this device. Kept in the profile (vela-spaces.json). VelaSync carries notes, websites and captures between devices with
 * the space; files stay on this one. Tabs, tab groups, names and icons are Zen's and Firefox's own, and so is bringing them
 * back after a restart.
 */
const FILE = "vela-spaces.json";
const EMPTY = { note: "", sites: [], captures: [], files: [] };
const MOST = { note: 20000, sites: 100, captures: 100, files: 100 };
/** The parts that sync, by the letter their entries begin with. */
export const PARTS = { n: "note", u: "sites", c: "captures" };

const text = (value, most) => typeof value === "string" ? value.replace(/\u0000/g, "").slice(0, most) : "";
export function webAddress(spec) {
  if (typeof spec !== "string" || spec.length > 4096) return null;
  const url = URL.parse(spec);
  return url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
}
/** A part as it may be kept, whatever wrote it. */
export function clean(part, value) {
  if (part === "note") return text(value, MOST.note);
  const list = Array.isArray(value) ? value.slice(0, MOST[part] * 2) : [];
  const seen = new Set();
  const once = (key, each) => key && !seen.has(key) && seen.add(key) ? each : null;
  return list.map(each => {
    if (part === "sites") { const url = webAddress(each?.url); return url && once(url, { url, title: text(each.title, 300) }); }
    if (part === "captures") return /^[0-9a-f]{32}$/.test(each?.token) ? once(each.token, { token: each.token, title: text(each.title, 300) }) : null;
    return typeof each === "string" && each.startsWith("/") ? once(each, each) : null;
  }).filter(Boolean).slice(0, MOST[part]);
}

const listeners = new Set();
let all = null, loading = null, saving = Promise.resolve();
const path = () => PathUtils.join(PathUtils.profileDir, FILE);

/** What stands for a space with no icon: its first letter, and its number when the name ends with one ("Space 2" is S2). */
export function spaceLetters(name) {
  const words = String(name ?? "").trim();
  return (Array.from(words)[0] ?? "").toUpperCase() + (/\S.*?(\d{1,2})$/.exec(words)?.[1] ?? "");
}

export const VelaSpaces = {
  async ready() {
    if (all) return;
    loading ??= IOUtils.readJSON(path()).catch(() => null).then(stored => {
      all = new Map();
      if (stored?.format === 1) for (const [id, value] of Object.entries(stored.spaces ?? {})) all.set(id, Object.fromEntries(Object.keys(EMPTY).map(part => [part, clean(part, value?.[part])])));
    });
    await loading;
  },
  /** What a space keeps. Call `ready` first. */
  of(id) { return { ...EMPTY, ...all?.get(id) }; },
  onChange(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  /** Puts one part in place. `from` tells listeners who changed it. */
  async set(id, part, value, from = "person") {
    await this.ready();
    const next = { ...this.of(id), [part]: clean(part, value) };
    if (JSON.stringify(next) === JSON.stringify(this.of(id))) return;
    if (next.note || next.sites.length || next.captures.length || next.files.length) all.set(id, next); else all.delete(id);
    for (const listener of [...listeners]) try { listener({ id, part, from }); } catch (error) { console.error(error); }
    saving = saving.then(() => IOUtils.writeJSON(path(), { format: 1, spaces: Object.fromEntries(all) }, { tmpPath: path() + ".tmp" })).catch(error => console.error("Vela: a browsing space could not be kept", error));
    await saving;
  },
  async add(id, part, each) { await this.ready(); await this.set(id, part, [each, ...this.of(id)[part]]); },
  /** A space that was deleted takes what it kept with it. */
  async forget(id) { await this.ready(); for (const part of Object.keys(EMPTY)) await this.set(id, part, part === "note" ? "" : []); },
  /** The space in use in a window, or null (private windows have none). */
  current(window) {
    const manager = window.gZenWorkspaces;
    return manager?.workspaceEnabled && !manager.privateWindowOrDisabled ? manager.getWorkspaces().find(space => space.uuid === manager.activeWorkspace) ?? null : null;
  },
};
