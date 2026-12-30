/* The ProairetOS Hub: the account and sync, what is coming up, Quick Capture, the newest downloads and tabs from another
 * device. Every line is something that was read; a part this ProairetOS does not hand over is left out.
 */
import { el, icon, button, browserWindow, say, watchPref } from "chrome://browser/content/vela/dom.js";
import { WHY_NOT } from "chrome://browser/content/vela/vela-capture.js";
const { VelaHub, whenWords } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaHub.sys.mjs");
const { VelaBridge } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaBridge.sys.mjs");
const { VelaSync } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaSync.sys.mjs");

const SITE = "https://proairetos.com";
const ACCOUNT = { "signed-in": "Signed in", local: "Data stays on this device", "signed-out": "Not signed in", locked: "Account locked" };
const SYNC = {
  waiting: "Waiting for ProairetOS", "signed-out": "Sign in to ProairetOS to sync", locked: "Unlock your account in ProairetOS to sync", local: "Your account keeps its data on this device",
  paused: "Browser sync is off in ProairetOS", "other-account": "Another account is signed in to ProairetOS", "too-large": "There is too much to sync",
};
export const TROUBLE = {
  offline: "Offline, will sync once connected", limited: "Your storage asked to wait, will try again", failed: "ProairetOS couldn’t sync, will try again",
};
const host = url => URL.parse(url)?.host.replace(/^www\./, "") ?? "";
const empty = text => el("p", { class: "v-empty" }, text);
const line = (mark, title, detail, onclick) => el("li", { class: "v-item" }, el("button", { type: "button", class: "v-item__open", onclick },
  mark, el("span", { class: "v-item__text" }, el("span", {}, title), detail && el("small", {}, detail))));
const part = (title, more) => {
  const body = el("ul", { class: "v-plain" });
  return { body, section: el("section", { class: "v-part", hidden: true }, el("div", { class: "v-head" }, el("h2", {}, title), more), body) };
};
const quiet = (label, run) => button(label, run, { class: "v-button v-button--quiet" });

export async function hub(panel, { onClose, latestDownloads }) {
  const owner = browserWindow();
  const flyout = owner.velaFlyout;
  const { can } = await VelaBridge.about();
  const go = async path => {
    if (await VelaBridge.open(SITE + path)) flyout.close(); else say("Couldn’t open ProairetOS.");
  };

  const other = part("From another device", quiet("All devices", () => owner.velaShow("devices")));

  // ---------- The account and sync ----------
  const account = el("small", {}), state = el("small", {});
  const syncNow = quiet("Sync now", async () => { syncNow.disabled = true; state.textContent = "Syncing"; try { await VelaSync.now(); } finally { syncNow.disabled = false; drawSync(); } });
  const syncOn = quiet("Set up sync", () => { flyout.close(); owner.velaSettings("sync"); });
  panel.append(el("header", { class: "v-hub" }, icon("proairetos"), el("div", { class: "v-row__text" }, el("strong", {}, "ProairetOS"), account, state), syncNow, syncOn));
  const drawSync = () => {
    const { on, error, state: now, lastRun, trouble } = VelaSync.status;
    syncNow.hidden = !on;
    syncOn.hidden = on;
    state.textContent = !on ? "Browser sync is off" : error ?? SYNC[now] ?? TROUBLE[trouble] ?? (lastRun ? `Synced ${new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(lastRun)}` : "Syncing");
  };
  drawSync();
  onClose(VelaSync.onChange(() => { drawSync(); drawDevice(); }));

  // ---------- Quick Capture ----------
  if (can.includes("capture-kinds")) {
    const words = el("input", { class: "v-search", id: "quick", maxlength: 500 });
    const status = el("p", { class: "v-status", role: "status" });
    let token = VelaHub.newToken(), sent = "";
    const save = button("Save", async () => {
      const title = words.value.trim();
      if (!title) { words.focus(); return; }
      if (sent && sent !== title) token = VelaHub.newToken();
      sent = title;
      save.disabled = true;
      const reason = await VelaHub.capture(token, { title });
      save.disabled = false;
      status.textContent = reason ? WHY_NOT[reason] : "Saved to Capture";
      if (!reason) { words.value = sent = ""; token = VelaHub.newToken(); }
      words.focus();
    });
    words.addEventListener("keydown", event => { if (event.key === "Enter" && !save.disabled) save.click(); });
    words.addEventListener("input", () => { status.textContent = ""; });
    panel.append(el("section", { class: "v-part" }, el("div", { class: "v-head" }, el("h2", {}, el("label", { for: "quick" }, "Quick Capture"))), el("div", { class: "v-line" }, words, save), status));
  }

  // ---------- Coming up ----------
  if (can.includes("today")) {
    const next = part("Coming up");
    panel.append(next.section);
    const draw = value => {
      if (!value) return;
      account.textContent = ACCOUNT[value.account];
      next.section.hidden = !Services.prefs.getBoolPref("vela.hub.upcoming", true) || ["signed-out", "locked"].includes(value.account);
      next.body.replaceChildren(...(value.next === null ? [empty("Couldn’t read your schedule.")] : value.next.length
        ? value.next.slice(0, 4).map(each => line(null, each.title, whenWords(each), () => void go("/calendar")))
        : [empty(value.whole ? "Nothing in the next 24 hours." : "Part of your schedule couldn’t be read.")]));
    };
    let latest = null;
    onClose(VelaHub.follow(value => { latest = value; draw(value); }));
    watchPref("vela.hub.", () => draw(latest));
  }

  // ---------- Downloads ----------
  const files = part("Recent downloads", quiet("All downloads", () => owner.velaShow("downloads")));
  panel.append(files.section);
  onClose(await latestDownloads(3, rows => { files.section.hidden = !rows.length; files.body.replaceChildren(...rows); }));

  // ---------- Another device ----------
  panel.append(other.section);
  function drawDevice() {
    const { on, devices } = VelaSync.status;
    const device = on ? devices.filter(each => each.windows.some(window => window.tabs.length)).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0] : null;
    other.section.hidden = !device;
    if (device) other.body.replaceChildren(...device.windows.flatMap(window => window.tabs).slice(0, 3)
      .map(tab => line(icon("page"), tab.title || tab.url, `${host(tab.url)}, ${device.name}`, () => { VelaSync.openTabs(owner, [tab]); flyout.close(); })));
  }
  drawDevice();

  panel.append(el("div", { class: "v-foot" }, button("Open ProairetOS", () => void go("/today"))));
}
