/* The command bar: open tabs, browsing spaces, the reading list, Vela's settings and what the browser can do, in one list.
 * It looks only at what is on this device and never at the web: the address bar does that.
 */
import { el, icon, browserWindow } from "chrome://browser/content/vela/dom.js";
const { VelaReading } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaReading.sys.mjs");
const { VelaSpaces } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaSpaces.sys.mjs");
const MOST = 40;
const plain = text => String(text ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const host = url => URL.parse(url)?.host.replace(/^www\./, "") ?? "";

/** How well a row fits: every word must be in it; the start of its name counts most, then the start of a word. */
export function rank(words, title, more = "") {
  const name = plain(title), rest = plain(more);
  let points = 0;
  for (const word of plain(words).split(/\s+/).filter(Boolean)) {
    const at = name.indexOf(word);
    if (at === 0) points += 4; else if (at > 0 && /[^\p{L}\p{N}]/u.test(name[at - 1])) points += 3; else if (at > 0) points += 2; else if (rest.includes(word)) points += 1; else return 0;
  }
  return points;
}

export async function commands(panel, { privateWindow }) {
  const owner = browserWindow(), flyout = owner.velaFlyout, { gBrowser } = owner;
  await Promise.all([VelaReading.ready(), VelaSpaces.ready()]);
  const manager = owner.gZenWorkspaces, spacesOn = manager?.workspaceEnabled && !manager.privateWindowOrDisabled;
  const spaces = spacesOn ? manager.getWorkspaces() : [];
  const nameOf = new Map(spaces.map(space => [space.uuid, space.name]));
  const tabs = [...new Set([...(spacesOn ? manager.allStoredTabs : []), ...gBrowser.tabs])].filter(tab => !tab.closing && (spacesOn || !tab.hidden) && !tab.hasAttribute("zen-empty-tab") && tab.linkedBrowser);
  const all = owner.velaCommands(), notesRow = all.find(each => each.id === "notes");
  const rows = [
    ...tabs.sort((a, b) => b.lastAccessed - a.lastAccessed).map(tab => ({ group: "Tabs", title: tab.label, more: tab.linkedBrowser.currentURI?.spec, picture: tab.getAttribute("image"), icon: "page",
      detail: [host(tab.linkedBrowser.currentURI?.spec), spaces.length > 1 && nameOf.get(tab.getAttribute("zen-workspace-id"))].filter(Boolean).join(", "), current: tab.selected, run: () => { gBrowser.selectedTab = tab; } })),
    ...spaces.filter(space => space.uuid !== manager.activeWorkspace).map(space => ({ group: "Browsing spaces", title: space.name, icon: "workspaces", run: () => manager.changeWorkspaceWithID(space.uuid) })),
    ...all.filter(each => !each.hidden && !each.disabled).map(each => ({ group: "Actions", title: each.label, more: each.words, icon: each.icon, keys: each.keys, own: each.run })),
    ...(privateWindow ? [] : VelaReading.list("page")).map(entry => ({ group: "Reading list", title: entry.title, more: entry.url, icon: "read", detail: host(entry.url),
      run: () => { gBrowser.selectedTab = gBrowser.addTab(entry.url, { triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({}) }); } })),
    ...(privateWindow ? [] : VelaReading.list("note")).map(entry => ({ group: "Notes", title: entry.title || entry.note.trim().split("\n")[0], more: entry.note, icon: "note", own: notesRow?.run })),
  ];
  const field = el("input", { class: "v-command", type: "text", role: "combobox", "aria-label": "Commands and tabs", "aria-expanded": "true", "aria-controls": "commands", "aria-autocomplete": "list", spellcheck: "false", maxlength: 200 });
  const list = el("div", { id: "commands", role: "listbox", "aria-label": "Results", class: "v-commands" });
  let shown = [], at = 0;
  // This page goes with the flyout, and what it would still run with it: the window's own functions are handed to the window.
  const run = row => { flyout.close(); if (row.own) owner.setTimeout(row.own, 0, row.words ?? ""); else void row.run(); };
  const mark = next => {
    at = shown.length ? (next + shown.length) % shown.length : 0;
    const options = list.querySelectorAll("[role=option]");
    options.forEach((each, index) => each.setAttribute("aria-selected", String(index === at)));
    if (at) options[at]?.scrollIntoView({ block: "nearest" }); else document.scrollingElement.scrollTop = 0;
    field.setAttribute("aria-activedescendant", options[at]?.id ?? "");
  };
  const draw = () => {
    const words = field.value.trim();
    // With nothing typed: the tabs looked at last, then what the browser can do.
    shown = words ? rows.map(row => ({ row, points: rank(words, row.title, `${row.more ?? ""} ${row.detail ?? ""}`) })).filter(each => each.points).sort((a, b) => b.points - a.points).slice(0, MOST).map(each => each.row)
      : [...rows.filter(row => row.group === "Tabs" && !row.current).slice(0, 5), ...rows.filter(row => ["Browsing spaces", "Actions"].includes(row.group))];
    // Rows of one kind stand together, the kind with the best row first.
    const groups = [...new Set(shown.map(row => row.group))];
    shown = groups.flatMap(name => shown.filter(row => row.group === name));
    if (words) shown.push({ group: "Address bar", title: `Search for “${words}”`, icon: "search", own: owner.velaSearch, words });
    let last = "";
    list.replaceChildren(...shown.flatMap((row, index) => {
      const head = row.group !== last && el("div", { class: "v-commands__head", role: "presentation" }, row.group);
      last = row.group;
      const safe = /^(?:chrome:|resource:|page-icon:|cached-favicon:|data:image\/)/i.test(row.picture ?? "");
      return [head, el("div", { role: "option", id: `command-${index}`, class: "v-commands__row", onclick: () => run(row), onmousemove: () => { if (at !== index) mark(index); } },
        safe ? el("img", { src: row.picture, alt: "", width: 16, height: 16 }) : icon(row.icon), el("span", { class: "v-item__text" }, el("span", {}, row.title), row.detail && el("small", {}, row.detail)), row.keys && el("kbd", {}, row.keys))];
    }).filter(Boolean));
    mark(0);
  };
  field.addEventListener("input", draw);
  field.addEventListener("keydown", event => {
    if (event.isComposing) return;
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: Math.min(at + 8, shown.length - 1), PageUp: Math.max(at - 8, 0) }[event.key];
    if (to !== undefined) { event.preventDefault(); mark(to); }
    if (event.key === "Enter" && shown[at]) { event.preventDefault(); run(shown[at]); }
  });
  panel.append(el("div", { class: "v-command-line" }, icon("search"), field), list);
  draw();
  field.focus();
}
