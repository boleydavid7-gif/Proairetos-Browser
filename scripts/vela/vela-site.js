/* The page in view: what can be done with it, and its site's own settings (VelaSite.sys.mjs). Read when it opens; each
 * change is the browser's own and holds at once.
 */
import { el, icon, button, browserWindow, say, ask } from "chrome://browser/content/vela/dom.js";
const { VelaSite } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaSite.sys.mjs");
const { VelaSecurity } = ChromeUtils.importESModule("chrome://browser/content/vela/VelaSecurity.sys.mjs");

const CONNECTION = { secure: "Secure connection", "not-secure": "Not secure", partly: "Parts of this page aren’t secure", exception: "You accepted this site’s certificate", "not-verified": "Connection not verified" };

export function site(panel) {
  const owner = browserWindow(), browser = owner.gBrowser.selectedBrowser;
  const now = VelaSite.read(browser);
  const connection = VelaSecurity.connection(browser);
  const tools = owner.velaCommands().filter(each => each.tool && !each.hidden);
  const row = (title, ...end) => el("div", { class: "v-setting" }, el("span", { class: "v-row__text" }, title), ...end);
  const select = (title, value, options, set) => el("label", { class: "v-setting" }, el("span", { class: "v-row__text" }, title),
    el("select", { class: "v-select", onchange: event => set(event.target.value) }, ...options.map(([each, label]) => el("option", { value: each, selected: each === value }, label))));
  const section = (title, ...rest) => el("section", { class: "v-part" }, title && el("div", { class: "v-head" }, el("h2", {}, title)), ...rest);

  panel.append(
    el("div", { class: "v-head v-head--page" }, el("div", { class: "v-row__text" }, el("h1", {}, now?.host ?? "This page"),
      now && !now.reader && el("small", { class: `v-connection v-connection--${connection.state}` }, CONNECTION[connection.state]))),
    el("div", { class: "v-tools" }, ...tools.map(each => el("button", { type: "button", class: "v-tool", disabled: each.disabled, title: each.keys ? `${each.label} (${each.keys})` : each.label,
      onclick: () => { owner.velaFlyout.close(); owner.setTimeout(each.run, 0); } }, icon(each.icon), el("span", {}, each.short ?? each.label)))));
  if (!now) return;

  const zoom = el("output", { class: "v-value" }, `${now.zoom}%`);
  const step = (name, label, run) => el("button", { type: "button", class: "v-icon-button", title: label, "aria-label": label, onclick: async () => {
    run();
    await new Promise(resolve => requestAnimationFrame(resolve));
    zoom.textContent = `${Math.round(owner.ZoomManager.getZoomForBrowser(browser) * 100)}%`;
  } }, icon(name));
  panel.append(section(null,
    row("Zoom", step("minus", "Zoom out", () => owner.FullZoom.reduce()), zoom, step("plus", "Zoom in", () => owner.FullZoom.enlarge()), step("undo", "Usual size", () => void owner.FullZoom.reset())),
    !now.reader && select("Appearance", now.scheme, [["none", "Usual"], ["light", "Light"], ["dark", "Dark"]], value => VelaSite.setScheme(browser, value)),
    select("Sound", now.quiet ? "off" : "on", [["on", "On"], ["off", "Off"]], value => VelaSite.setQuiet(browser, value === "off")),
    select("Autoplay", now.autoplay, [["default", "Usual"], ["allow", "Audio and video"], ["block", "Without sound"], ["block-all", "Nothing"]], value => VelaSite.setAutoplay(browser, value)),
    now.protection !== null && select("Tracking protection", now.protection ? "on" : "off", [["on", "On"], ["off", "Off"]], value => VelaSite.setProtection(browser, value === "on"))));
  panel.append(section("Permissions", ...now.permissions.map(each => el("label", { class: "v-setting" }, el("span", { class: "v-row__text" }, each.label, each.once && el("small", {}, "This visit")),
    el("select", { class: "v-select", disabled: each.fixed, onchange: event => VelaSite.setPermission(browser, each.id, event.target.value) },
      ...[["ask", each.id === "popup" ? "Usual" : "Ask"], ["allow", "Allow"], ["block", "Block"]].map(([value, label]) => el("option", { value, selected: value === each.value }, label)))))));
  panel.append(el("div", { class: "v-foot" },
    button("Remove site data…", event => ask(event.currentTarget, `Remove what ${now.host} keeps here? You may be signed out of it.`, "Remove", async () => {
      const kept = (await VelaSecurity.siteData())?.sites.find(each => now.host === each.site || now.host.endsWith(`.${each.site}`));
      if (kept) await VelaSecurity.removeSiteData(kept.site);
      say(kept ? `Data removed for ${kept.site}.` : "This site keeps no data here.");
    }), { class: "v-button v-button--quiet" }),
    button("Certificate and media", () => { owner.velaFlyout.close(); owner.BrowserCommands.pageInfo(null, "securityTab"); }, { class: "v-button v-button--quiet" })));
}
