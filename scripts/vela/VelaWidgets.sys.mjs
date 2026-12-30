/* The widgets on the new tab page: what ProairetOS's Today shows, each off until chosen. Your day is what VelaHub already
 * follows; Quick capture only hands words over; the rest are filled by ProairetOS through the shared folder, only while a
 * page shows them (want-widgets names which, widgets.json holds them) and kept nowhere in Vela.
 */
import { setTimeout, clearTimeout } from "resource://gre/modules/Timer.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, { VelaBridge: "chrome://browser/content/vela/VelaBridge.sys.mjs" });

const WANT = "want-widgets";
const FILE = "widgets.json";
const LOOK = 2000;
const ACCOUNTS = new Set(["signed-in", "local", "signed-out", "locked"]);
const SKIES = new Set(["clear", "partly", "cloudy", "fog", "rain", "snow", "storm"]);

/** In the order they are offered; `column` is where a card stands, as on Today. `needs` is what this ProairetOS has to know; `file` says widgets.json fills it. */
export const WIDGETS = [
  { id: "weather", title: "Weather", column: 2, pref: "vela.home.weather", needs: "widgets", file: true },
  { id: "day", title: "Your day", column: 0, pref: "vela.home.upcoming", needs: "today" },
  { id: "todo", title: "Today’s to-do", column: 1, pref: "vela.home.todo", needs: "widgets", file: true },
  { id: "capture", title: "Quick capture", column: 0, pref: "vela.home.capture", needs: "capture-kinds" },
  { id: "practices", title: "Daily practices", column: 1, pref: "vela.home.practices", needs: "widgets", file: true },
  { id: "attention", title: "Worth your attention", column: 2, pref: "vela.home.attention", needs: "widgets", file: true },
];

/** Where the person put them: `{ columns: [[id…]×3], heights: { id: px }, widths: [share×3] }`. A card not named stands where it does by default. */
export const LAYOUT = "vela.home.layout";
const share = value => Number.isFinite(value) ? Math.round(Math.min(3, Math.max(0.3, value)) * 1000) / 1000 : 1;
export function readLayout(text) {
  let kept = null;
  try { kept = JSON.parse(text || "null"); } catch { /* Not a layout: the usual one. */ }
  const left = new Set(["day", "todo", "weather", "capture", "practices", "attention"]);
  const columns = [0, 1, 2].map(at => (Array.isArray(kept?.columns?.[at]) ? kept.columns[at] : []).filter(id => left.delete(id)));
  for (const id of left) columns[WIDGETS.find(each => each.id === id).column].push(id);
  const heights = {};
  for (const { id } of WIDGETS) if (Number.isFinite(kept?.heights?.[id])) heights[id] = Math.round(Math.min(1200, Math.max(96, kept.heights[id])));
  return { columns, heights, widths: [0, 1, 2].map(at => share(kept?.widths?.[at] ?? 1)) };
}
/** The layout after one change of the person's: a card moved (`column`, before the card `before`), a height (null for its own), or widths. */
export function arranged(layout, { id, column, before, height, widths }) {
  const known = WIDGETS.some(each => each.id === id);
  const next = { columns: layout.columns.map(each => [...each]), heights: { ...layout.heights }, widths: layout.widths };
  if (known && [0, 1, 2].includes(column) && before !== id) {
    next.columns = next.columns.map(each => each.filter(one => one !== id));
    const at = next.columns[column].indexOf(before);
    next.columns[column].splice(at < 0 ? next.columns[column].length : at, 0, id);
  }
  if (known && height === null) delete next.heights[id];
  else if (known && Number.isFinite(height)) next.heights[id] = height;
  if (Array.isArray(widths)) next.widths = widths;
  return readLayout(JSON.stringify(next));
}

const words = (value, most) => typeof value === "string" ? value.slice(0, most) : "";
const list = (value, one) => Array.isArray(value) ? value.slice(0, 30).map(one).filter(Boolean) : null;
/** What ProairetOS wrote, checked. A widget that is null could not be read, which is not the same as empty. */
export function readWidgets(value) {
  if (value?.format !== 1 || !ACCOUNTS.has(value.account)) return null;
  const out = { account: value.account };
  if ("todo" in value) out.todo = list(value.todo, each => words(each?.id, 200) && words(each?.title, 200) ? { id: words(each.id, 200), title: words(each.title, 200), done: each.done === true } : null);
  if ("weather" in value) {
    const sky = value.weather;
    out.weather = sky === "off" ? "off" : Number.isFinite(sky?.temp) && SKIES.has(sky.sky) ? { temp: Math.round(sky.temp), sky: sky.sky, day: sky.day !== false, label: words(sky.label, 60), place: words(sky.place, 80),
      hours: list(sky.hours, each => SKIES.has(each?.sky) && Number.isFinite(each.temp) ? { when: words(each.when, 20), sky: each.sky, day: each.day !== false, temp: Math.round(each.temp) } : null)?.slice(0, 5) ?? [],
      days: list(sky.days, each => SKIES.has(each?.sky) && Number.isFinite(each.high) && Number.isFinite(each.low) ? { when: words(each.when, 20), sky: each.sky, high: Math.round(each.high), low: Math.round(each.low), chance: Number.isFinite(each.chance) ? Math.round(each.chance) : null } : null)?.slice(0, 5) ?? [] } : null;
  }
  if ("practices" in value) out.practices = list(value.practices, each => words(each?.detail, 200) ? { id: words(each.id, 20), app: words(each.app, 40), title: words(each.detail, 200), open: words(each.open, 1000), add: words(each.add, 1000), time: words(each.time, 20), progress: Number.isFinite(each.progress) ? Math.min(1, Math.max(0, each.progress)) : null } : null);
  if ("attention" in value) out.attention = list(value.attention, each => words(each?.title, 200) ? { id: words(each.id, 20), app: words(each.app, 40), title: words(each.title, 200), detail: words(each.detail, 200), open: words(each.open, 1000) } : null);
  return out;
}

let listener = null;
let asked = "";
let timer = 0;
let seen = 0;
let last = null;
async function look() {
  clearTimeout(timer);
  timer = 0;
  if (!asked) return;
  const at = await lazy.VelaBridge.changedAt(FILE);
  if (at !== seen) {
    const value = at ? readWidgets(await lazy.VelaBridge.readShared(FILE)) : null;
    if (!asked) return;
    seen = at;
    last = value;
    listener?.(last);
  }
  if (asked && !timer) timer = setTimeout(look, last ? LOOK : 250);
}

export const VelaWidgets = {
  /** What was read last, or null before ProairetOS has answered. */
  get last() { return last; },
  /** Follows the widgets named, or none. `run` is called with every change. */
  follow(names, run) {
    listener = run;
    const next = names.join();
    if (next === asked) return;
    asked = next;
    if (!next) {
      clearTimeout(timer);
      timer = 0;
      seen = 0;
      last = null;
      void lazy.VelaBridge.removeShared(WANT);
      return;
    }
    void lazy.VelaBridge.writeShared(WANT, { format: 1, show: names }).then(look);
  },
  /** Looks now, after something was changed from here. */
  look,
  /** A request left by a browser that ended without closing. */
  start() { if (!asked) void lazy.VelaBridge.removeShared(WANT); },
};
