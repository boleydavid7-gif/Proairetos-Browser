/* Capture: the page, link or words picked, looked over before they are saved to Proairetos's own Capture. In a ProairetOS
 * session they are handed to the app, which answers once they are kept; elsewhere, or with an older ProairetOS, the same
 * words open in Proairetos's Capture, where they are saved.
 */
import { el, button, browserWindow } from "chrome://browser/content/vela/dom.js";
const { VelaHub } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaHub.sys.mjs");
const { VelaSpaces } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaSpaces.sys.mjs");
const { VelaBridge } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaBridge.sys.mjs");

const KINDS = [["do", "Do"], ["remember", "Remember"], ["make-time", "Make time"], ["thinking", "Thinking"]];
export const WHY_NOT = {
  locked: "Your account is locked in ProairetOS. Open it there, then save again.",
  unavailable: "ProairetOS couldn’t save this. Try again.",
  "no-answer": "ProairetOS didn’t answer, so this wasn’t saved. Try again.",
};
const localDay = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

export async function capture(panel) {
  const owner = browserWindow();
  const flyout = owner.velaFlyout;
  const { title = "", text = "", url = "" } = flyout.data ?? {};
  const direct = Boolean(VelaBridge.app) && await VelaHub.can("capture-kinds");
  let kind = null, token = VelaHub.newToken(), sent = "";

  const name = el("input", { class: "v-search", id: "title", value: title, maxlength: 500 });
  const chosen = text && el("textarea", { class: "v-search v-words", id: "words", rows: 4 }, text);
  const note = el("textarea", { class: "v-search v-words", id: "note", rows: 2 });
  const withPage = el("input", { type: "checkbox", id: "page", checked: true });
  const day = el("input", { type: "date", class: "v-search", id: "day", min: localDay(new Date()), value: localDay(new Date()) });
  const time = el("input", { type: "time", class: "v-search", id: "time" });
  const when = el("div", { class: "v-pair", hidden: true }, field("Day", day), field("Time (optional)", time));
  const kinds = direct && el("div", { class: "v-segments v-segments--wide", role: "radiogroup", "aria-label": "Category" }, ...KINDS.map(([value, label]) => el("label", {},
    el("input", { type: "radio", name: "kind", value, onclick: event => {
      // Choosing the chosen one again takes the choice away: sorting stays optional.
      if (kind === value) { kind = null; event.target.checked = false; } else kind = value;
      when.hidden = kind !== "make-time";
    } }), el("span", {}, label))));
  const status = el("p", { class: "v-status", role: "status" });
  const save = button(direct ? "Save" : "Open in Proairetos", () => void send(), { class: "v-button v-button--main", type: "submit" });
  const form = el("form", { class: "v-form", onsubmit: event => event.preventDefault() },
    kinds, field("Title", name), chosen && field("Selected text", chosen), field("Note (optional)", note), when,
    url && el("label", { class: "v-check" }, withPage, el("span", {}, URL.parse(url)?.host ?? url)),
    status, el("div", { class: "v-actions" }, button("Cancel", () => flyout.close()), save));
  name.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); save.click(); } });

  async function send() {
    const heading = name.value.trim();
    if (!heading) { status.textContent = "A title is needed."; name.focus(); return; }
    if (!day.checkValidity() && kind === "make-time") { status.textContent = "Choose a day from today on."; day.focus(); return; }
    const notes = [chosen && chosen.value.trim(), note.value.trim(), url && withPage.checked && url].filter(Boolean).join("\n\n");
    if (!direct) {
      flyout.close();
      owner.velaOpen(VelaBridge.captureAddress([heading, notes].filter(Boolean).join("\n")), "capture");
      return;
    }
    const fields = { kind, title: heading, notes, ...(kind === "make-time" && day.value ? { day: day.value, time: time.value || undefined } : {}) };
    // Changed after a try that failed: another capture. Unchanged: the same one, kept once.
    if (sent && sent !== JSON.stringify(fields)) token = VelaHub.newToken();
    sent = JSON.stringify(fields);
    save.disabled = true;
    status.textContent = "";
    const reason = await VelaHub.capture(token, fields);
    if (reason) { save.disabled = false; status.textContent = WHY_NOT[reason]; return; }
    // The space it was captured in keeps a link to it; the words themselves are only in Proairetos.
    const space = VelaSpaces.current(owner);
    if (space) await VelaSpaces.add(space.uuid, "captures", { token, title: heading }).catch(console.warn);
    panel.replaceChildren(el("p", { class: "v-done", role: "status" }, "Saved to Capture"));
    setTimeout(() => flyout.close(), 1200);
  }
  panel.append(form);
  name.focus();
  name.select();
}
function field(label, input) { return el("div", { class: "v-label" }, el("label", { for: input.id }, label), input); }
