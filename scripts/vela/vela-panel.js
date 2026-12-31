/* What the flyout under the toolbar shows (VelaFlyout.sys.mjs): browsing spaces, downloads and tabs from other devices here,
 * the Hub and Capture in files of their own. Each shows what the browser holds now and follows it while it is open.
 */
import { el, icon, button, iconButton, browserWindow, say, ask, followColors, size, number, listKeys } from "chrome://browser/content/vela/dom.js";

const { VelaSpaces, spaceLetters, webAddress } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaSpaces.sys.mjs");
const { VelaHandoff } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaHandoff.sys.mjs");
const owner = browserWindow();
const flyout = owner.velaFlyout;
const panel = document.getElementById("panel");
const onClose = run => window.addEventListener("unload", run, { once: true });
const { PrivateBrowsingUtils } = ChromeUtils.importESModule("resource://gre/modules/PrivateBrowsingUtils.sys.mjs");
const isPrivate = PrivateBrowsingUtils.isWindowPrivate(owner);
const empty = text => el("p", { class: "v-empty" }, text);
/** Redraws a list and keeps the keyboard where it was (by `data-key`). */
function redraw(list, ...children) {
  const held = list.contains(document.activeElement) ? document.activeElement.closest("[data-key]")?.dataset.key : null;
  list.replaceChildren(...children.flat().filter(Boolean));
  if (held) [...list.querySelectorAll("[data-key]")].find(each => each.dataset.key === held)?.querySelector("button")?.focus();
}

// ---------- Workspaces ----------
const ICON_NAMES = ["globe-1", "star-1", "heart", "flag", "bookmark", "briefcase", "school", "book", "code", "brush", "palette", "music", "video", "image", "game-controller", "mail", "chat", "people", "basket", "card", "coins", "wallet", "cutlery", "cafe", "airplane", "map", "bed", "paw", "leaf", "sun", "moon", "cloud", "flask", "rocket", "construct", "key"];
async function workspaces() {
  const manager = owner.gZenWorkspaces;
  if (!manager?.workspaceEnabled || manager.privateWindowOrDisabled) {
    panel.append(empty(isPrivate ? "Private windows have no browsing spaces." : "Browsing spaces are off in Browser settings."));
    return;
  }
  const list = el("ul", { class: "v-list" });
  let renaming = null;
  const mark = space => {
    const drawn = /^chrome:\/\/browser\/skin\/zen-icons\/[\w./-]+\.svg$/.test(space.icon ?? "");
    return el("span", { class: "v-tile", "aria-hidden": "true" },
      drawn ? el("span", { class: "v-icon", style: `--icon: url("${space.icon}")` }) : space.icon || spaceLetters(space.name));
  };
  const name = field => {
    const text = field.value.trim().slice(0, 60);
    const space = manager.getWorkspaces().find(each => each.uuid === renaming);
    renaming = null;
    if (space && text && text !== space.name) manager.saveWorkspace({ ...space, name: text });
    draw();
  };
  const row = (space, all) => {
    const current = space.uuid === manager.activeWorkspace;
    const tabs = [...manager.allStoredTabs].filter(tab => !tab.closing && !tab.hasAttribute("zen-empty-tab") && !tab.hasAttribute("zen-essential") && tab.getAttribute("zen-workspace-id") === space.uuid).length;
    if (renaming === space.uuid) {
      const field = el("input", { class: "v-field", value: space.name, maxlength: 60, "aria-label": "Space name", onblur: () => { if (renaming && field.value !== space.name) name(field); },
        onkeydown: event => { if (event.key === "Enter") name(field); if (event.key === "Escape") { event.stopPropagation(); renaming = null; draw(); } } });
      queueMicrotask(() => { field.focus(); field.select(); });
      return el("li", { class: "v-item", "data-key": space.uuid }, mark(space), field);
    }
    return el("li", { class: "v-item", "data-key": space.uuid, "aria-current": current && "true" },
      el("button", { type: "button", class: "v-item__open", "aria-current": current && "true", onclick: () => { flyout.close(); if (!current) void manager.changeWorkspaceWithID(space.uuid); } },
        mark(space), el("span", { class: "v-item__text" }, el("span", {}, space.name), el("small", {}, tabs === 1 ? "1 tab" : `${number(tabs)} tabs`))),
      el("span", { class: "v-item__actions" },
        iconButton("chevron-right", `Details of ${space.name}`, () => void details(space.uuid), { title: "Details" }),
        iconButton("edit", `Rename ${space.name}`, () => { renaming = space.uuid; draw(); }, { title: "Rename" }),
        all.length > 1 && iconButton("trash", `Delete ${space.name}`, event => ask(event.currentTarget, `${tabs ? `Delete ${space.name} and close its ${tabs === 1 ? "tab" : `${number(tabs)} tabs`}?` : `Delete ${space.name}?`}${Object.values(VelaSpaces.of(space.uuid)).some(part => part.length) ? " Its note, websites and links to captures and files go too." : ""}`, "Delete", async () => {
          if (current) await manager.changeWorkspaceWithID(all.find(each => each.uuid !== space.uuid).uuid);
          await manager.removeWorkspace(space.uuid);
          await VelaSpaces.forget(space.uuid);
        }), { title: "Delete" })));
  };
  const draw = () => { const all = manager.getWorkspaces(); redraw(list, ...all.map(space => row(space, all))); };
  const add = el("button", { type: "button", class: "v-item__open", onclick: async () => {
    const all = manager.getWorkspaces();
    let title = "Space", at = 1;
    while (all.some(space => space.name === title)) title = `Space ${(at += 1)}`;
    const made = await manager.createAndSaveWorkspace(title);
    renaming = made?.uuid ?? null;
    draw();
    // Entering the new workspace hands the keyboard to its page once the switch is done; the name comes first.
    const back = () => requestAnimationFrame(() => { if (renaming) { flyout.focus(); list.querySelector(".v-field")?.focus(); } });
    owner.addEventListener("TabSwitchDone", back, { once: true });
    setTimeout(() => owner.removeEventListener("TabSwitchDone", back), 2000);
  } }, el("span", { class: "v-tile v-tile--plain", "aria-hidden": "true" }, icon("plus")), "New space");
  const front = [list, el("div", { class: "v-add" }, el("div", { class: "v-item" }, add))];
  panel.append(...front);
  listKeys(list);
  await VelaSpaces.ready();
  draw();

  // ---------- One space: its icon, groups, websites, note, captures and files ----------
  let leave = null;
  const heading = panel.querySelector(".v-head--page");
  async function details(id) {
    const space = () => manager.getWorkspaces().find(each => each.uuid === id);
    if (!space()) return;
    const body = el("div", { class: "v-space" });
    const back = iconButton("chevron-left", "All browsing spaces", () => {
      leave?.();
      leave = null;
      body.remove();
      heading.replaceChildren(el("h1", {}, "Browsing spaces"));
      panel.append(...front);
      draw();
      [...list.querySelectorAll("[data-key]")].find(each => each.dataset.key === id)?.querySelector("button")?.focus();
    });
    for (const each of front) each.remove();
    heading.replaceChildren(back, el("h1", {}, space().name));
    panel.append(body);
    const current = () => manager.activeWorkspace === id;
    const section = (title, ...rest) => el("section", { class: "v-part" }, el("div", { class: "v-head" }, el("h2", {}, title), ...rest));
    const linkRow = (mark, title, detail, open, remove) => el("li", { class: "v-item" },
      el("button", { type: "button", class: "v-item__open", title, onclick: open }, icon(mark), el("span", { class: "v-item__text" }, el("span", {}, title), detail && el("small", {}, detail))),
      el("span", { class: "v-item__actions" }, iconButton("trash", `Remove ${title}`, remove)));
    /** Takes one thing off and offers to put it back. */
    const takeOff = async (part, each, title) => {
      const before = VelaSpaces.of(id)[part];
      await VelaSpaces.set(id, part, before.filter(other => other !== each));
      say(`${title} removed.`, { label: "Undo", run: () => VelaSpaces.set(id, part, before) });
    };

    const icons = el("div", { class: "v-icons", role: "radiogroup", "aria-label": "Icon" }, ...ICON_NAMES.map(name => {
      const address = `chrome://browser/skin/zen-icons/selectable/${name}.svg`;
      return el("label", { title: name.replace(/-\d$/, "").replaceAll("-", " ") }, el("input", { type: "radio", name: "icon", checked: space().icon === address, "aria-label": name.replaceAll("-", " "),
        onchange: () => manager.saveWorkspace({ ...space(), icon: address }) }), el("span", { class: "v-icon", style: `--icon: url("${address}")` }));
    }));
    const note = el("textarea", { class: "v-search v-words", id: "space-note", rows: 4, maxlength: 20000 }, VelaSpaces.of(id).note);
    let later = 0;
    const keep = () => { clearTimeout(later); later = 0; return VelaSpaces.set(id, "note", note.value); };
    note.addEventListener("input", () => { clearTimeout(later); later = setTimeout(keep, 500); });
    note.addEventListener("blur", () => void keep());

    const groups = section("Tab groups"), groupList = el("ul", { class: "v-plain" });
    const addPage = button("Add this page", async () => {
      const browser = owner.gBrowser.selectedBrowser, url = webAddress(browser.currentURI?.spec);
      if (url) await VelaSpaces.add(id, "sites", { url, title: browser.contentTitle || url });
    }, { class: "v-button v-button--quiet" });
    const sites = section("Saved websites", addPage), siteList = el("ul", { class: "v-plain" });
    const captures = section("Captured here"), captureList = el("ul", { class: "v-plain" });
    const files = section("Files", button("Add files", async () => {
      const picker = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
      picker.init(owner.browsingContext, "Add files", Ci.nsIFilePicker.modeOpenMultiple);
      picker.appendFilters(Ci.nsIFilePicker.filterAll);
      // The flyout closes when the window with the files takes over; what was chosen is kept all the same.
      picker.open(async answer => {
        if (answer !== Ci.nsIFilePicker.returnOK) return;
        for (const file of picker.files) await VelaSpaces.add(id, "files", file.path);
      });
    }, { class: "v-button v-button--quiet" })), fileList = el("ul", { class: "v-plain" });
    groups.append(groupList); sites.append(siteList); captures.append(captureList); files.append(fileList);
    body.append(section("Icon"), icons, groups, sites, el("section", { class: "v-part" }, el("div", { class: "v-head" }, el("h2", {}, el("label", { for: "space-note" }, "Note"))), el("div", { class: "v-line" }, note)), captures, files);

    const drawKept = async () => {
      const kept = VelaSpaces.of(id);
      addPage.disabled = !webAddress(owner.gBrowser.selectedBrowser.currentURI?.spec);
      siteList.replaceChildren(...kept.sites.map(each => linkRow("page", each.title || each.url, URL.parse(each.url)?.host.replace(/^www\./, ""), async () => {
        flyout.close();
        if (!current()) await manager.changeWorkspaceWithID(id);
        owner.gBrowser.selectedTab = owner.gBrowser.addTab(each.url, { triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({}) });
      }, () => void takeOff("sites", each, each.title || each.url))));
      captures.hidden = !kept.captures.length;
      captureList.replaceChildren(...kept.captures.map(each => linkRow("capture", each.title, null, () => { flyout.close(); owner.velaOpen(`https://proairetos.com/?open=item:vela-${each.token}`); }, () => void takeOff("captures", each, each.title))));
      const there = await Promise.all(kept.files.map(each => IOUtils.exists(each).catch(() => false)));
      fileList.replaceChildren(...kept.files.map((each, at) => {
        const name = PathUtils.filename(each);
        const { FileUtils } = ChromeUtils.importESModule("resource://gre/modules/FileUtils.sys.mjs");
        const row = linkRow("file", name, there[at] ? null : "Moved or deleted", () => { flyout.close(); new FileUtils.File(each).launch(); }, () => void takeOff("files", each, name));
        if (!there[at]) row.querySelector("button").disabled = true;
        return row;
      }));
      if (document.activeElement !== note && !later && note.value !== kept.note) note.value = kept.note;
    };
    const drawGroups = () => {
      const mine = owner.gBrowser.tabGroups.filter(group => group.tabs[0]?.getAttribute("zen-workspace-id") === id);
      groups.hidden = !mine.length;
      groupList.replaceChildren(...mine.map(group => el("li", { class: "v-item" }, el("button", { type: "button", class: "v-item__open", onclick: async () => {
        flyout.close();
        if (!current()) await manager.changeWorkspaceWithID(id);
        group.collapsed = false;
        owner.gBrowser.selectedTab = group.tabs[0];
      } }, icon("folder"), el("span", { class: "v-item__text" }, el("span", {}, group.label || "Tab group"), el("small", {}, group.tabs.length === 1 ? "1 tab" : `${number(group.tabs.length)} tabs`))))));
    };
    for (const each of [siteList, captureList, fileList, groupList]) listKeys(each);
    drawGroups();
    await drawKept();
    const off = VelaSpaces.onChange(change => { if (change.id === id) void drawKept(); });
    leave = () => { off(); if (later) void keep(); };
    back.focus();
  }
  onClose(() => leave?.());
  let waiting = 0;
  const soon = () => { if (!renaming) { cancelAnimationFrame(waiting); waiting = requestAnimationFrame(draw); } };
  const names = ["ZenWorkspacesUIUpdate", "ZenWorkspaceDataChanged"], tabs = ["TabOpen", "TabClose", "TabAttrModified"];
  for (const each of names) owner.addEventListener(each, soon);
  for (const each of tabs) owner.gBrowser.tabContainer.addEventListener(each, soon);
  onClose(() => {
    for (const each of names) owner.removeEventListener(each, soon);
    for (const each of tabs) owner.gBrowser.tabContainer.removeEventListener(each, soon);
  });
}

// ---------- Downloads ----------
async function downloads() {
  const { Downloads } = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
  const { DownloadsCommon } = ChromeUtils.importESModule("moz-src:///browser/components/downloads/DownloadsCommon.sys.mjs");
  const all = await Downloads.getList(isPrivate ? Downloads.PRIVATE : Downloads.PUBLIC);
  const list = el("ul", { class: "v-list" });
  // What may be done with a finished file besides opening it here; nothing from a private window goes to another app's own storage.
  const can = isPrivate ? [] : await VelaHandoff.abilities();
  const offered = (ability, pref) => can.includes(ability) && Services.prefs.getBoolPref(pref, true);
  const handOver = async (run, done) => { say("Working…"); const why = await run; say(why ?? done); };
  const elsewhere = (download, name) => {
    const { path } = download.target;
    if (/\.ics$/i.test(name) && offered("calendar", "vela.proairetos.calendar")) return iconButton("calendar", `Add ${name} to Calendar`, () => void handOver(VelaHandoff.toCalendar(path), "Opened in Calendar for review."));
    // Pictures and PDFs open in Vela; the system's own app for them is one press away.
    const app = !isPrivate && Services.prefs.getBoolPref("vela.open.defaultApps", true) && /\.(pdf|png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(name) ? VelaHandoff.defaultApp({ type: download.contentType ?? "", name }) : null;
    return app && iconButton("open-out", `Open ${name} in ${app.name}`, () => app.open(path));
  };
  const clear = button("Clear finished", async () => {
    const gone = (await all.getAll()).filter(each => each.stopped && !each.hasPartialData);
    for (const each of gone) { await all.remove(each); await each.finalize(true); }
  });
  const rows = new Map();
  // A download waiting to begin has no start time yet.
  const begun = download => download.startTime?.getTime() ?? Infinity;
  const keys = new WeakMap();
  let count = 0;
  const keyOf = download => { if (!keys.has(download)) keys.set(download, String(count += 1)); return keys.get(download); };
  const nameOf = download => PathUtils.filename(download.target.path);
  const moment = time => new Intl.DateTimeFormat(undefined, Date.now() - time < 86400000 ? { timeStyle: "short" } : { dateStyle: "medium" }).format(time);
  /** What the browser says of it: never a guess about safety. */
  const words = download => {
    if (download.error?.becauseBlockedByReputationCheck || download.error?.becauseBlockedByContentAnalysis) return "Blocked, it may harm your device";
    if (download.error?.becauseBlockedByParentalControls) return "Blocked by parental controls";
    if (download.error) return "Couldn’t download";
    if (download.canceled) return download.hasPartialData ? "Paused" : "Canceled";
    if (download.succeeded) return [!download.target.exists && "Moved or deleted", download.target.size > 0 && size(download.target.size), download.startTime && moment(download.startTime)].filter(Boolean).join(", ");
    if (download.stopped) return "Waiting";
    return download.hasProgress ? `${size(download.currentBytes)} of ${size(download.totalBytes)}` : size(download.currentBytes);
  };
  const row = download => {
    const name = nameOf(download);
    const here = download.succeeded && download.target.exists;
    const running = !download.stopped;
    const blocked = Boolean(download.error?.becauseBlockedByReputationCheck || download.error?.becauseBlockedByContentAnalysis);
    const open = el("button", { type: "button", class: "v-item__open", disabled: !here, title: name, onclick: () => void DownloadsCommon.openDownload(download, { openWhere: "tab" }).catch(() => say(`Couldn’t open ${name}.`)) },
      icon("file"), el("span", { class: "v-item__text" }, el("span", {}, name), el("small", {}, words(download)),
        running && el("progress", { "aria-label": name, max: "100", value: download.hasProgress ? String(download.progress) : null })));
    return el("li", { class: "v-item", "data-key": keyOf(download) }, open, el("span", { class: "v-item__actions" },
      here && elsewhere(download, name),
      here && offered("files", "vela.proairetos.files") && iconButton("files", `Save ${name} to Files`, () => void handOver(VelaHandoff.toFiles(download.target.path), `${name} saved to Files.`)),
      here && iconButton("folder", `Show ${name} in its folder`, () => void download.showContainingDirectory().catch(() => say("Couldn’t open the folder."))),
      running && iconButton("close", `Cancel ${name}`, () => void download.cancel()),
      !running && !download.succeeded && !blocked && iconButton("reload", `Download ${name} again`, () => void download.start().catch(() => {})),
      !running && iconButton("trash", `Remove ${name} from the list`, () => void remove(download))));
  };
  const remove = async download => {
    await all.remove(download);
    // The rest of an unfinished download goes with it; a finished file stays where it is.
    if (!download.succeeded) { await download.finalize(true); return; }
    say(`${nameOf(download)} removed from the list.`, { label: "Undo", run: () => all.add(download) });
  };
  const none = el("li", {}, empty("No downloads."));
  const finish = () => {
    if (rows.size) none.remove(); else list.append(none);
    clear.disabled = ![...rows.keys()].some(each => each.stopped && !each.hasPartialData);
  };
  const place = download => {
    const next = row(download), old = rows.get(download);
    const held = old?.contains(document.activeElement);
    // Newest first; a redraw keeps its place.
    if (old) old.replaceWith(next);
    else { const after = [...rows].find(([each]) => begun(each) < begun(download))?.[1]; if (after) after.before(next); else list.append(next); }
    rows.set(download, next);
    if (held) next.querySelector("button:not(:disabled)")?.focus();
    finish();
  };
  // Progress arrives many times a second; the panel draws it at most four.
  const late = new Map();
  const view = {
    onDownloadAdded: place,
    onDownloadChanged(download) {
      if (download.stopped) { clearTimeout(late.get(download)); late.delete(download); if (rows.has(download)) place(download); return; }
      if (!late.has(download)) late.set(download, setTimeout(() => { late.delete(download); if (rows.has(download)) place(download); }, 250));
    },
    onDownloadRemoved(download) { clearTimeout(late.get(download)); late.delete(download); rows.get(download)?.remove(); rows.delete(download); finish(); },
  };
  panel.append(list, el("div", { class: "v-foot" }, clear, button("Open folder", async () => {
    const { FileUtils } = ChromeUtils.importESModule("resource://gre/modules/FileUtils.sys.mjs");
    DownloadsCommon.showDirectory(new FileUtils.File(await Downloads.getPreferredDownloadsDirectory()));
  }, { class: "v-button v-button--quiet" })));
  listKeys(list);
  finish();
  await all.addView(view);
  onClose(() => { void all.removeView(view); for (const each of late.values()) clearTimeout(each); });
}

// ---------- Tabs from other devices ----------
function devices() {
  if (isPrivate) { panel.append(empty("Private windows aren’t part of sync.")); return; }
  const { VelaSync } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaSync.sys.mjs");
  const list = el("div", { class: "v-list" });
  const settings = () => owner.velaSettings("sync");
  const open = tabs => {
    const opened = VelaSync.openTabs(owner, tabs);
    if (opened > 1) say(`${number(opened)} tabs opened.`);
  };
  const host = url => URL.parse(url)?.host.replace(/^www\./, "") ?? "";
  const draw = () => {
    const { on, unavailable, devices: known, inbox } = VelaSync.status;
    if (unavailable || !on) {
      redraw(list, empty(unavailable ? "Sync uses your ProairetOS account, in a ProairetOS session." : "Sync is off."), el("div", { class: "v-foot" }, button("Sync settings", settings)));
      return;
    }
    const others = known.map(device => ({ ...device, tabs: device.windows.flatMap(each => each.tabs) })).filter(device => device.tabs.length);
    const sentHere = inbox.length > 0 && el("section", {}, el("div", { class: "v-head" }, el("h2", {}, "Sent to this device")), el("ul", {}, ...inbox.map(each =>
      el("li", { class: "v-item", "data-key": each.id }, el("button", { type: "button", class: "v-item__open", title: each.title, onclick: () => { open([each]); void VelaSync.dismiss(each.id); } }, icon("page"),
        el("span", { class: "v-item__text" }, el("span", {}, each.title), el("small", {}, `${host(each.url)}, from ${each.from}`))),
        el("span", { class: "v-item__actions" }, iconButton("trash", `Remove ${each.title}`, () => void VelaSync.dismiss(each.id)))))));
    redraw(list, sentHere, others.length ? others.map(device => el("section", {},
      el("div", { class: "v-head" }, el("h2", {}, device.name), button("Open all", () => open(device.tabs), { class: "v-button v-button--quiet" })),
      el("ul", {}, ...device.tabs.map((tab, at) => el("li", { class: "v-item", "data-key": `${device.id}-${at}` },
        el("button", { type: "button", class: "v-item__open", title: tab.title || tab.url, onclick: () => open([tab]) }, icon("page"),
          el("span", { class: "v-item__text" }, el("span", {}, tab.title || tab.url), el("small", {}, host(tab.url))))))))) : !sentHere && empty("No tabs open on your other devices."));
  };
  panel.append(list);
  listKeys(list);
  draw();
  onClose(VelaSync.onChange(draw));
}

/** The newest finished downloads as rows, for the Hub, drawn again whenever one ends, goes or comes. */
async function latestDownloads(most, draw) {
  const { Downloads } = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
  const { DownloadsCommon } = ChromeUtils.importESModule("moz-src:///browser/components/downloads/DownloadsCommon.sys.mjs");
  const all = await Downloads.getList(isPrivate ? Downloads.PRIVATE : Downloads.PUBLIC);
  const show = async () => {
    const done = (await all.getAll()).filter(each => each.succeeded && each.target.exists).sort((a, b) => (b.startTime?.getTime() ?? 0) - (a.startTime?.getTime() ?? 0)).slice(0, most);
    draw(done.map(each => {
      const name = PathUtils.filename(each.target.path);
      return el("li", { class: "v-item" },
        el("button", { type: "button", class: "v-item__open", title: name, onclick: () => { flyout.close(); void DownloadsCommon.openDownload(each, { openWhere: "tab" }).catch(console.warn); } },
          icon("file"), el("span", { class: "v-item__text" }, el("span", {}, name), each.target.size > 0 && el("small", {}, size(each.target.size)))),
        el("span", { class: "v-item__actions" }, iconButton("folder", `Show ${name} in its folder`, () => void each.showContainingDirectory().catch(() => say("Couldn’t open the folder.")))));
    }));
  };
  const view = { onDownloadAdded() {}, onDownloadChanged: each => { if (each.stopped) void show(); }, onDownloadRemoved: () => void show() };
  await all.addView(view);
  await show();
  return () => void all.removeView(view);
}

function installWebsite() {
  if (isPrivate || !flyout.data) return;
  const { name, host, url, options, submit } = flyout.data;
  const title = el("input", { class: "v-field", id: "site-name", value: name, maxlength: 80, required: true, autocomplete: "off" });
  const badge = el("input", { class: "v-field", id: "site-badge", maxlength: 12, placeholder: "Emoji or initials", autocomplete: "off" });
  const pin = el("input", { type: "checkbox", checked: true, role: "switch" });
  const tile = el("span", { class: "v-tile", "aria-hidden": "true" });
  const favicon = el("img", { src: "page-icon:" + url, width: 24, height: 24, alt: "" });
  favicon.addEventListener("error", () => { if (tile.contains(favicon)) tile.replaceChildren(icon("page")); });
  const install = el("button", { type: "submit", class: "v-button v-button--main" }, "Install");
  const preview = () => {
    const text = badge.value.trim();
    tile.replaceChildren(text || favicon);
    install.disabled = !title.value.trim();
  };
  title.addEventListener("input", preview);
  badge.addEventListener("input", preview);
  preview();
  panel.append(el("form", { class: "v-form v-install", onsubmit: event => {
    event.preventDefault();
    if (install.disabled || !title.value.trim()) return;
    install.disabled = true;
    void submit(title.value.trim(), badge.value.trim(), pin.checked);
    flyout.close();
  } },
    el("div", { class: "v-install-site" }, tile, el("bdi", { title: url }, host)),
    el("label", { class: "v-label" }, "Name", title),
    options && el("label", { class: "v-label" }, "Icon", badge, el("small", { class: "v-quiet" }, "Leave blank to use the website icon.")),
    options && el("label", { class: "v-install-pin" }, "Pin to dock", pin),
    !options && empty("Update ProairetOS to show saved sites in App Center and customize their icons."),
    el("div", { class: "v-actions" }, button("Cancel", () => flyout.close()), install)));
  title.focus();
  title.select();
}

const PANELS = {
  install: ["Install website", installWebsite],
  spaces: ["Browsing spaces", workspaces], downloads: ["Downloads", downloads], devices: ["Tabs from other devices", devices],
  hub: ["ProairetOS", async () => (await import("chrome://browser/content/vela/vela-hub.js")).hub(panel, { onClose, latestDownloads })],
  site: ["This page", async () => (await import("chrome://browser/content/vela/vela-site.js")).site(panel)],
  reading: ["Reading list and notes", async () => (await import("chrome://browser/content/vela/vela-reading.js")).reading(panel, { onClose })],
  commands: ["Commands and tabs", async () => (await import("chrome://browser/content/vela/vela-commands.js")).commands(panel, { privateWindow: isPrivate })],
  capture: ["Capture", async () => (await import("chrome://browser/content/vela/vela-capture.js")).capture(panel)],
};
followColors();
const name = new URLSearchParams(location.search).get("panel");
const [title, start] = PANELS[name] ?? PANELS.spaces;
document.title = title;
document.body.dataset.panel = name;
panel.setAttribute("aria-label", title);
if (!["hub", "capture", "site", "commands"].includes(name)) panel.append(el("div", { class: "v-head v-head--page" }, el("h1", {}, title)));
// The flyout is as tall as what it holds; past that the page scrolls.
new ResizeObserver(() => flyout?.fit(panel.scrollHeight)).observe(panel);
new MutationObserver(() => flyout?.fit(panel.scrollHeight)).observe(panel, { childList: true, subtree: true, attributes: true, characterData: true });
window.addEventListener("keydown", event => { if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector("dialog[open]")) flyout?.close(); });
flyout?.focus();
Promise.resolve(start()).then(() => {
  document.body.setAttribute("data-ready", "true");
  if (document.activeElement === document.body) panel.querySelector("input, .v-item[aria-current] button, button:not(:disabled)")?.focus({ focusVisible: Boolean(flyout?.byKeyboard) });
}).catch(error => { console.error("Vela: a flyout could not be drawn", error); panel.append(empty("Couldn’t read this.")); });
