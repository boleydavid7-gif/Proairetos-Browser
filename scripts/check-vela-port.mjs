#!/usr/bin/env node
/* Static checks for Vela's browser window, new tab page, branding and settings.
 * Run: node scripts/check-vela-port.mjs
 * To see the result, run scripts/vela-preview.sh (a real Zen release with Vela put in, as the build does).
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Script } from 'node:vm';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';

const root = resolve(import.meta.dirname, '..');
const read = file => readFileSync(resolve(root, file), 'utf8');
const browser = read('scripts/vela-native.js');
const chrome = read('scripts/vela-chrome.css');
const mods = read('scripts/vela-surfaces.css');
const places = read('scripts/vela-places.css');
const home = read('scripts/vela-home.css');
const notices = read('scripts/VELA_MODS_NOTICES.md');
const brand = read('scripts/apply-vela-branding.sh');
const brandLocale = read('scripts/brand-vela-ui.py');
const installer = read('scripts/apply-vela-native.sh');
// The preview and the .deb both put Vela in through vela-overlay.py.
const preview = read('scripts/vela-preview.sh') + read('scripts/vela-overlay.py');
const deb = read('scripts/package-vela-deb.sh');
const velaPrefs = read('prefs/zen/vela.yaml');
const welcomePrefs = read('prefs/zen/welcome.yaml');
execFileSync('bash', ['-n', resolve(root, 'scripts/vela-preview.sh')]);

// The window script parses, and keeps Firefox's tabs where Zen keeps them.
new Script(browser, { filename: 'scripts/vela-native.js' });
assert.ok(!/tabbrowser-tabs[^\n]*\.(append|prepend|before|after|moveBefore)\(/.test(browser),
  'never move Firefox\'s tab container; the tab row shows gBrowser\'s tabs');
assert.ok(browser.includes('gBrowser.selectedTab = tab') && browser.includes('removeTab(tab'),
  'the tab row selects and closes real tabs');
assert.ok(browser.includes('moveTabTo'), 'dragging moves real tabs');
assert.ok(browser.includes('id: "vela-tab-search"') && browser.includes('filterTabRows'), 'all-tabs panel searches open and recently closed tabs');
assert.ok(browser.includes('getClosedTabData(window)') && browser.includes('undoCloseTab(window, matches[0].index)'), 'recently closed tabs restore through Firefox SessionStore using a fresh index');
assert.ok(browser.includes('toggleMuteAudio(tab)') && browser.includes('soundplaying') && browser.includes('muted'), 'tab audio state can be muted and unmuted');
assert.ok(browser.includes('tabContextMenu'), 'right-click opens Firefox\'s own tab menu');
assert.ok(!browser.includes('zen.tabs.vertical.right-side'), 'Vela does not force Zen\'s sidebar to the right');
const modules = Object.fromEntries(readdirSync(resolve(root, 'scripts/vela')).map(name => [name, read('scripts/vela/' + name)]));
const bridge = modules['VelaBridge.sys.mjs'];
const tokens = modules['tokens.css'], flyout = modules['VelaFlyout.sys.mjs'], palette = modules['VelaPalette.sys.mjs'];
assert.ok(browser.includes('gZenWorkspaces') && modules['vela-panel.js'].includes('changeWorkspaceWithID'), 'workspaces are Zen\'s own');
assert.ok(!/vela-rail|VelaRail|VelaApps|vela-apps/.test(browser + chrome + Object.values(modules).join('')), 'the application sidebar and its app list are gone');
assert.ok(flyout.includes('openPopup') && !flyout.includes('SidebarController'), 'what the toolbar opens lies over the page and never moves it');
for (const name of Object.keys(modules).filter(each => /js$/.test(each))) execFileSync('node', ['--check', '--input-type=module'], { input: modules[name] });
assert.ok(bridge.includes('.includes("Proairetos")') && bridge.includes('"/opt/Proairetos/proairetos"')
  && bridge.includes('--proairetos-open-url=') && bridge.includes('vela.proairetos.openInApp')
  && bridge.includes('privateBrowsingId') && browser.includes('VelaBridge.watchPages()')
  && velaPrefs.includes('name: vela.proairetos.openInApp'),
  'proairetos.com pages go to ProairetOS only in its session, and the choice can be turned off');
assert.ok(!browser.includes('PathUtils.homeDir'), 'PathUtils.homeDir does not exist in this Firefox');
assert.ok(palette.includes('Services.dirsvc.get("Home"') && palette.includes('vela.theme.colors'), 'the ProairetOS palette is found through the home folder');
assert.ok(tokens.includes('AccentColor') && tokens.includes('Canvas') && tokens.includes('[vela-colors="system"]'), 'system colors use the system\'s own colors');
assert.ok(tokens.includes('prefers-reduced-motion') && tokens.includes('prefers-contrast') && tokens.includes('forced-colors'), 'the design system answers reduced motion, more contrast and high contrast');
assert.ok(home.includes('@VELA_LOGO@') && !home.includes('--mark-') && !chrome.includes('vela-logo-tint') && home.includes('@VELA_BYLINE_OS@'),
  'the mark is the picture itself, never tinted');
assert.ok(chrome.includes('pointer-events: none;') && chrome.includes('.vela-tab-close:focus-visible'),
  'hidden tab close controls do not intercept clicks and remain keyboard reachable');
assert.ok(mods.includes('menupopup') && mods.includes('_moz-menuactive') && mods.includes('.subviewbutton') && mods.includes('menuseparator') && mods.includes('panelview'),
  'menus, panels and their rows share one treatment');
assert.ok(browser.includes('close.setAttribute("aria-label", `Close tab: ${text}`)') && browser.includes('item.setAttribute("aria-label", container ?'),
  'tab and close controls have meaningful accessible names');
assert.ok(browser.includes('TRUSTED_ICON'), 'only favicons Firefox resolved are shown in the window');

// The design system: a size, a corner, a time or a color is set once, in vela/tokens.css (docs/VELA_DESIGN_SYSTEM.md).
// Drawn content keeps its own: the logo's colors, masks (black only says what is kept), and 0 to 2 px lines.
const roles = read('scripts/vela-roles.css');
const sheets = { 'vela-chrome.css': chrome, 'vela-surfaces.css': mods, 'vela-places.css': places, 'vela-home.css': home, 'vela-roles.css': roles, 'vela/vela-page.css': modules['vela-page.css'] };
const known = new Set([...tokens.matchAll(/(--vela-[\w-]+):/g)].map(m => m[1]));
for (const [name, text] of Object.entries(sheets)) {
  const plain = text.replace(/\/\*[^]*?\*\//g, '').replace(/url\("data:[^"]*"\)/g, 'url()');
  const faults = [];
  for (const [declaration, property, value] of plain.matchAll(/([\w-]+)\s*:\s*([^;{}]+)[;}]/g)) {
    if (/^(?:mask|--mark-)/.test(property)) continue;
    const said = declaration.trim().slice(0, 90);
    if (/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch)\(/i.test(value)) faults.push(`color: ${said}`);
    if (/^(?:font-size|line-height|border-(?:\w+-)*radius|gap|padding|margin|transition|animation-duration)/.test(property)
      && [...value.replace(/var\([^)]*\)/g, '').matchAll(/(?<![\w.-])(\d*\.?\d+)(px|ms|s|rem|em)\b/g)].some(([, number, unit]) => (unit === 'px' ? Number(number) > 2 : Number(number) > 0))) faults.push(`measure: ${said}`);
  }
  // A pseudo-element inside :is() is dropped without a word, and the rule draws nothing.
  for (const [said] of plain.matchAll(/:(?:is|where)\([^(){}]*::(?!part|-moz-tree)[^)]*\)/g)) faults.push(`pseudo-element in :is(): ${said}`);
  // A token that does not exist draws nothing and says nothing.
  const own = new Set([...text.matchAll(/(--vela-[\w-]+)\s*:/g)].map(m => m[1]));
  for (const [, token] of plain.matchAll(/var\((--vela-[\w-]+)/g)) if (!known.has(token) && !own.has(token) && !(browser + Object.values(modules).join('')).includes(token)) faults.push(`unknown token: ${token}`);
  assert.deepEqual(faults, [], `scripts/${name} sets values of its own`);
}
// Dialog buttons: the same rules in a patched release and in Zen's source.
execFileSync('python3', [resolve(root, 'scripts/vela-overlay.py'), 'pages', resolve(tmpdir(), 'vela-pages-check.css')]);
const pagesSheet = readFileSync(resolve(tmpdir(), 'vela-pages-check.css'), 'utf8');
assert.ok(pagesSheet.startsWith('@-moz-document url-prefix("about:') && !/url(?:-prefix)?\("http/.test(pagesSheet), 'vela/pages.css is for the browser\'s own pages, never a website');
assert.ok(read('src/zen/common/styles/zen-theme.css').includes(read('scripts/vela-dialogs.css')), 'run: scripts/vela-overlay.py dialogs src/zen/common/styles/zen-theme.css');
assert.ok(installer.includes('vela-roles.css') && installer.includes('vela/pages.css'), 'the build has the same stylesheets as the preview and the package');

// Every icon the styles or the script name is packaged.
const icons = new Set(readdirSync(resolve(root, 'scripts/vela-icons')));
const named = new Set([
  ...[...chrome.matchAll(/url\("vela-icons\/([^"]+)"\)/g)].map(m => m[1]),
  ...[...(browser + chrome + mods + Object.values(modules).join('')).matchAll(/chrome:\/\/browser\/content\/vela-icons\/([\w-]+\.svg)"/g)].map(m => m[1]),
  'workspaces.svg', 'speaker.svg', 'speaker-muted.svg',
  // Named by the window's scripts: a place's icon, icon("…") and iconButton("…").
  ...[...(modules['vela-hub.js'] + modules['vela-panel.js'] + modules['vela-page.js']).matchAll(/(?:icon: |icon\(|iconButton\()"([a-z-]+)"/g)].map(m => m[1] + '.svg'),
]);
for (const icon of named) assert.ok(icons.has(icon), `missing icon: scripts/vela-icons/${icon}`);
assert.ok(chrome.includes('url("vela-logo.svg")') && existsSync(resolve(root, 'scripts/vela-small.svg')), 'logo');
assert.ok(chrome.includes('url("fonts/eb-garamond-500.woff2")') && existsSync(resolve(root, 'scripts/fonts/eb-garamond-500.woff2')),
  'the wordmark\'s serif');
assert.ok(existsSync(resolve(root, 'scripts/fonts/OFL-EB-Garamond.txt')), 'the font\'s license travels with it');

// The new tab page: its content rules allow images but no web fonts, so the serif is a drawing.
assert.ok(!/@font-face/.test(home), 'the new tab page cannot load web fonts');
assert.ok(home.includes('/* @tokens */'), 'the start page is drawn from the design system');
assert.ok(preview.includes('VELA_PREVIEW_WIDTH') && preview.includes('VELA_PREVIEW_HEIGHT') && preview.includes('VELA_PREVIEW_DISPLAY'),
  'the real-browser preview supports isolated compact viewport smoke tests');
assert.ok(preview.includes('DISPLAY=":${display}" setsid') && preview.includes('"about:newtab"') && preview.includes('sleep 15'),
  'the preview browser starts the real new-tab page in its own X session');
assert.ok(welcomePrefs.includes('zen.welcome-screen.seen') && welcomePrefs.includes('value: true'),
  'Vela skips Zen first-run welcome so the start page is visible');
const previewPrefs = resolve(tmpdir(), 'vela-preview-user.js');
execFileSync('python3', [resolve(root, 'scripts/vela-overlay.py'), 'prefs', previewPrefs, 'user']);
assert.ok(readFileSync(previewPrefs, 'utf8').includes('user_pref("zen.welcome-screen.seen", true);'),
  'the preview profile receives the welcome-screen suppression preference');
const generatedPrefs = readFileSync(previewPrefs, 'utf8');
assert.ok(generatedPrefs.includes('user_pref("zen.welcome-screen.always-show", false);')
  && generatedPrefs.includes('user_pref("browser.startup.homepage", "about:newtab");')
  && generatedPrefs.includes('user_pref("browser.startup.page", 1);')
  && generatedPrefs.includes('user_pref("browser.newtabpage.activity-stream.nova.enabled", true);'),
  'the preview profile opens Vela new-tab directly instead of Zen welcome');
assert.ok(preview.includes('xdotool windowfocus') && preview.includes('--new-window "about:newtab"'),
  'the preview navigates the visible Zen window directly to the Vela new-tab page');
assert.ok(preview.includes('vela-overlay.py" newtab') && deb.includes('vela-overlay.py newtab')
  && preview.includes('activity-stream.css') && preview.includes('release.rglob("*.ja")'),
  'both preview and DEB patch the Activity Stream stylesheet actually used by new tabs');
const built = resolve(tmpdir(), 'vela-home-check.css');
execFileSync('python3', [resolve(root, 'scripts/build-vela-home.py'), built], { stdio: 'inherit' });
assert.ok(!readFileSync(built, 'utf8').includes('@VELA_'), 'every placeholder in vela-home.css is filled');

// Packaging into the build, and the preview doing the same.
for (const text of [installer, preview]) {
  assert.ok(text.includes('vela-styles.css') && text.includes('vela-native.js') && text.includes('vela-icons'),
    'stylesheet, script and icons are packaged under chrome://browser/content/');
  assert.ok(text.includes('browser-main') && text.includes('activity-stream.css'), 'browser.xhtml and the new tab sheet');
}
assert.ok(deb.includes('vela-overlay.py window') && deb.includes('vela-overlay.py brand') && deb.includes('DisableAppUpdate'),
  'the .deb puts Vela in like the preview, brands it and turns the release\'s updater off');
// ProairetOS works the package's version out from the file's name (velaVersion in its computer.cjs): change both together.
assert.ok(deb.includes('version="1:${own/-beta/~beta}"') && deb.includes('deb="$out/vela_${own}_amd64.deb"'), 'the package\'s version has the epoch that puts it after the ones numbered after Zen');
assert.ok(installer.includes('vela-home begin'), 'the new tab sheet is replaced, not added again, on a second run');
assert.ok(installer.includes('vela-surfaces.css') && preview.includes('vela-surfaces.css') && installer.includes('vela-overlay.py places'), 'menus, panels and Firefox\'s own sidebar panels are styled in the build too');

// Settings the layout depends on.
const pref = (file, name) => read(file).match(new RegExp(`- name: ${name.replaceAll('.', '\\.')}\\n(?:  \\w+: .*\\n)*?  value: (.*)`))?.[1];
assert.equal(pref('prefs/zen/view.yaml', 'zen.view.use-single-toolbar'), 'false', 'two-row window');
assert.equal(pref('prefs/zen/view.yaml', 'zen.view.sidebar-expanded'), 'false', 'Zen\'s own sidebar stays narrow and out of sight');
assert.equal(pref('prefs/zen/view.yaml', 'zen.view.show-newtab-button-top'), 'false', 'new tabs at the end of the row');
assert.equal(pref('prefs/zen/zen-urlbar.yaml', 'zen.urlbar.replace-newtab'), 'false', 'the new tab page, not a floating bar');
assert.equal(pref('prefs/zen/zen-urlbar.yaml', 'zen.urlbar.behavior'), 'normal', 'the address field stays in the toolbar');
assert.equal(pref('prefs/zen/welcome.yaml', 'zen.welcome-screen.seen'), 'true', 'Zen\'s welcome is skipped');
assert.equal(pref('prefs/firefox/newtab.yaml', 'browser.newtabpage.activity-stream.feeds.topsites'), 'true', 'shortcut tiles');
for (const name of ['vela.theme.colors', 'vela.hub.show', 'vela.capture.button', 'vela.mods.findbar', 'vela.mods.urlbar', 'vela.mods.menus',
  'browser.newtabpage.pinned', 'browser.topsites.useRemoteSetting']) {
  assert.ok(velaPrefs.includes(`- name: ${name}\n`), `missing setting ${name}`);
}
JSON.parse(velaPrefs.match(/- name: browser\.newtabpage\.pinned\n  value: '(.*)'/)[1]);

// Both build paths add Vela controls to the browser's own Settings.
assert.ok(installer.includes('preferences engine/browser/components/preferences/preferences.xhtml'));
assert.ok(preview.includes('preferences(content / "preferences/preferences.xhtml")'));
assert.ok(modules['vela-page.js'].includes('mainPrefPane'));
assert.doesNotMatch(browser, /vela-menu-(settings|security|browser)/);
assert.doesNotMatch(modules['vela-page.js'], /browser.translations.automaticallyPopup|topSitesRows|showSearch/);

// Built-in mods and their notices.
for (const [preference, attribute] of [['findbar', 'vela-mod-findbar'], ['urlbar', 'vela-mod-urlbar'], ['menus', 'vela-mod-menus']]) {
  assert.ok(browser.includes('vela.mods.' + preference), 'missing mod preference ' + preference);
  assert.ok(mods.includes('[' + attribute + '="true"]'), 'missing mod CSS ' + attribute);
}
assert.ok(notices.includes('RobotoSkunk') && notices.includes('matteo-tafuro') &&
  notices.includes('KiKaraage') && notices.includes('MIT License'),
  'upstream community mod attributions and permission notices must be preserved');

// Branding.
const surfer = JSON.parse(read('surfer.json'));
for (const [kind, brandInfo] of Object.entries(surfer.brands)) {
  for (const key of ['brandShorterName', 'brandShortName', 'brandFullName']) {
    assert.ok(!/\bZen\b/.test(brandInfo[key]), `${kind} ${key} still says Zen`);
  }
}
// Updates never reach Zen's server; on Linux the package updates Vela.
assert.ok(!JSON.stringify(surfer).includes('zen-browser.app'), 'no Vela build may ask Zen for updates');
assert.ok(surfer.updateHostname.endsWith('.invalid'), 'the update address never resolves');
assert.ok(read('configs/linux/mozconfig').includes('--disable-updater'), 'Linux builds have no updater of their own');
assert.ok(!read('configs/common/mozconfig').includes('zen-browser/desktop'), 'the build names Vela\'s source repository');
// Sharing and the mods store do not reach Zen's servers.
for (const file of ['prefs/zen/share.yaml', 'prefs/zen/mods.yaml', 'src/build/moz-build.patch',
  'src/browser/components/preferences/zenMarketplace.inc.xhtml']) {
  assert.ok(!/^[^#\n]*zen-browser\.app/m.test(read(file).split('\n').filter(l => !l.startsWith('-')).join('\n')),
    `${file} still points at a Zen server`);
}
assert.equal(pref('prefs/zen/share.yaml', 'zen.share.enabled'), 'false', 'sharing is off');
assert.ok(read('src/zen/share/ZenShareManager.mjs').includes('"zen.share.enabled"'), 'sharing checks its switch');
assert.ok(read('src/zen/boosts/ZenBoostsEditor.mjs').includes('"zen.share.enabled"'), 'boost sharing checks its switch');
assert.ok(brand.includes('python3 scripts/brand-vela-ui.py') &&
  brandLocale.includes('ZEN_BROWSER') && brandLocale.includes('convert_locale'),
  'brand visible Zen UI strings as Vela without replacing engine identifiers');
assert.ok(brandLocale.includes('restore_damaged_locale') &&
  brandLocale.includes('result.count("\\n")') && brandLocale.includes('MERGED_FTL_KEYS'),
  'branding must preserve translation newlines and recover old corrupt settings');
execFileSync('python3', ['scripts/test-brand-vela-ui.py'], { cwd: root, stdio: 'inherit' });

for (const [name, cssText] of [['window', chrome], ['surfaces', mods], ['places', places], ['home', home], ['tokens', tokens], ['page', modules['vela-page.css']]]) {
  const braces = [...cssText.matchAll(/[{}]/g)].reduce((n, match) => n + (match[0] === '{' ? 1 : -1), 0);
  assert.equal(braces, 0, name + ' CSS brace balance');
}

assert.ok(browser.includes('id: "vela-tab-hover"') && browser.includes('dismissTabHover'), 'tab hover cards and cleanup');
assert.ok(velaPrefs.includes('name: vela.tabs.hoverPreview'), 'hover preference is packaged');
assert.ok(read('scripts/package-vela-deb.sh').includes('"DisableFirefoxAccounts": true')
  && read('prefs/zen/vela.yaml').includes('identity.fxaccounts.enabled'), 'Vela has no Firefox account sign-in');
console.log('Vela checks passed. scripts/vela-preview.sh shows the result in a real Zen release.');
