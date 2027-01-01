/* What Vela gets from ProairetOS for its Hub, Capture and new tab page, through the folder the two share
 * (VelaBridge.sys.mjs): a capture handed over and answered, and what is coming up in the next 24 hours, by title and time.
 * Nothing is kept in Vela. While something shows what is coming up, one look at a file's time every few seconds tells
 * whether it changed; with nothing showing it, nothing runs and ProairetOS takes the file away.
 */
import { setTimeout, clearTimeout } from "resource://gre/modules/Timer.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, { VelaBridge: "chrome://browser/content/vela/VelaBridge.sys.mjs" });

const WANT = "want-today";
const TODAY = "today.json";
const ANSWER_MS = 8000;
const LOOK = 5000;
const ACCOUNTS = new Set(["signed-in", "local", "signed-out", "locked"]);

const time = at => new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(at);
/** "Until 5:00 PM", "9:00 AM", "Tomorrow, 9:00 AM". */
export function whenWords({ start, end }, now = Date.now()) {
  if (start <= now) return `Until ${time(end)}`;
  const day = new Date(now);
  const tomorrow = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime();
  return start < tomorrow ? time(start) : `Tomorrow, ${time(start)}`;
}

/** What ProairetOS wrote, checked: `{ account, next, whole }`, or null. `next` null is "couldn't be read", not "nothing". */
export function readToday(value, now = Date.now()) {
  if (value?.format !== 1 || !ACCOUNTS.has(value.account)) return null;
  const next = Array.isArray(value.next) ? value.next.filter(each => typeof each?.title === "string" && each.title && Number.isFinite(each.start) && Number.isFinite(each.end) && each.end > now)
    .slice(0, 8).map(({ title, start, end, app }) => ({ title: title.slice(0, 200), start, end, app: typeof app === "string" ? app.slice(0, 20) : "" })) : null;
  return { account: value.account, next, whole: value.whole === true };
}

const listeners = new Set();
let timer = 0;
let seen = -1;
let last = null;
async function look() {
  clearTimeout(timer);
  timer = 0;
  if (!listeners.size) return;
  const at = await lazy.VelaBridge.changedAt(TODAY);
  if (at !== seen) {
    seen = at;
    last = at ? await lazy.VelaBridge.readShared(TODAY) : null;
    for (const listener of [...listeners]) try { listener(readToday(last)); } catch (error) { console.error(error); }
  }
  if (listeners.size && !timer) timer = setTimeout(look, last ? LOOK : 250);
}

export const VelaHub = {
  /** What this ProairetOS answers: "capture-kinds" and "today" are the Hub's. */
  async can(ability) { return (await lazy.VelaBridge.about()).can.includes(ability); },

  /** Follows what is coming up. The listener is called with it now and on every change; the return value stops it. */
  follow(listener) {
    listeners.add(listener);
    if (listeners.size === 1) { seen = -1; last = null; void lazy.VelaBridge.want(WANT, true).then(look); }
    else if (last) listener(readToday(last));
    return () => {
      if (!listeners.delete(listener) || listeners.size) return;
      clearTimeout(timer);
      timer = 0;
      void lazy.VelaBridge.want(WANT, false);
    };
  },
  /** A request left by a browser that ended without closing. */
  start() { if (!listeners.size) void lazy.VelaBridge.want(WANT, false); },

  /**
   * Hands a capture to ProairetOS and waits for its answer: null once kept, else why not ("locked", "unavailable",
   * "no-answer"). `token` is the capture's id there, so the same one asked for again is kept once.
   */
  async capture(token, { kind = null, title, notes = "", day, time: at }) {
    const request = `capture-${token}.json`, answer = `captured-${token}.json`;
    if (!(await lazy.VelaBridge.writeShared(request, { format: 1, kind, title, notes, day, time: at }))) return "no-answer";
    for (let waited = 0; waited < ANSWER_MS; waited += 100) {
      await new Promise(resolve => setTimeout(resolve, 100));
      const value = await lazy.VelaBridge.readShared(answer);
      if (value?.format !== 1) continue;
      await lazy.VelaBridge.removeShared(answer);
      return value.kept === true ? null : value.reason === "locked" ? "locked" : "unavailable";
    }
    // Not taken: taken back, so it is not kept later without the person knowing.
    await lazy.VelaBridge.removeShared(request);
    return "no-answer";
  },
  /**
   * Asks ProairetOS for one thing the person chose (VelaHandoff.sys.mjs, "sync now"). Null once done, else why not. A
   * request nobody took is taken back, so it is not done later without the person knowing.
   */
  async ask(request, most) {
    const token = this.newToken();
    if (!(await lazy.VelaBridge.writeShared(`ask-${token}.json`, { format: 1, ...request }))) return "no-answer";
    for (const end = Date.now() + most; Date.now() < end;) {
      await new Promise(resolve => setTimeout(resolve, 150));
      const value = await lazy.VelaBridge.readShared(`asked-${token}.json`);
      if (value?.format !== 1) continue;
      await lazy.VelaBridge.removeShared(`asked-${token}.json`);
      return value.done === true ? null : ["locked", "full", "too-large", "missing", "nothing"].includes(value.reason) ? value.reason : "unavailable";
    }
    await lazy.VelaBridge.removeShared(`ask-${token}.json`);
    return "no-answer";
  },
  newToken() { return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join(""); },
};
