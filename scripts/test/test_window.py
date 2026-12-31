#!/usr/bin/env python3
"""Vela's window in the real browser: the tab row, the flyout, and the new tab page.
python3 scripts/test/test_window.py <patched release folder>"""
import json
import shutil
import sys
import time
import unittest
from pathlib import Path

from vela_browser import FakeApp, Site, Vela, gtk_block

APP = Path(sys.argv.pop()) if len(sys.argv) > 1 else Path(".vela-preview/app")
DARK = {"page": "#17130f", "surface": "#211c16", "raised": "#2b241c", "text": "#f4e8d1", "accent": "#ebb25f"}
ADD = "const add = url => gBrowser.addTab(url, { triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({}) });"
# The middle of an element on the screen.
AT = "const at = e => { const r = e.getBoundingClientRect(); return [mozInnerScreenX + r.x + r.width / 2, mozInnerScreenY + r.y + r.height / 2, r.width, r.height]; };"
PREFS = ("vela.home.continue", "vela.home.upcoming", "vela.home.wallpaper", "ui.systemUsesDarkTheme")


class Window(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fake = FakeApp().__enter__()
        cls.site = Site().__enter__()
        cls.vela = Vela(APP)
        cls.vela.js("window.moveTo(0, 0); window.firstTab = gBrowser.selectedTab")

    @classmethod
    def tearDownClass(cls):
        cls.vela.close()
        cls.site.__exit__()

    def setUp(self):
        self.js, self.wait = self.vela.js, self.vela.wait

    def tearDown(self):
        self.js("""for (const name of args[0]) Services.prefs.clearUserPref(name);
          SidebarController.hide(); velaFlyout.close();
          for (const popup of document.querySelectorAll('menupopup, panel')) if (popup.state === 'open') popup.hidePopup();
          gBrowser.selectedTab = firstTab;
          for (const tab of [...gBrowser.tabs]) if (tab !== firstTab && !tab.hasAttribute('zen-empty-tab') && !tab.closing) gBrowser.removeTab(tab);
          for (const other of Services.wm.getEnumerator('navigator:browser')) if (other !== window) other.close();
          await sleep(300);""", list(PREFS))
        self.assertEqual(self.vela.errors(), [])

    def size(self, width, height=800):
        self.js("window.resizeTo(args[0], args[1]); await sleep(450)", width, height)

    def tabs(self):
        return self.js("return gBrowser.visibleTabs.filter(t => !t.closing).map(t => t.linkedBrowser.currentURI.spec)")

    def panel(self, name):
        self.js("velaFlyout.close(); await sleep(150); velaShow(args[0])", name)
        self.wait("return velaFlyout.isOpen && velaFlyout.page?.body?.hasAttribute('data-ready')", f"the {name} flyout")
        self.js("await sleep(250)")

    # ---------- The frame ----------
    def test_every_size_keeps_its_controls_and_the_selected_tab(self):
        self.js(ADD + "for (let i = 0; i < 9; i++) add(args[0] + '/long-name-' + i); gBrowser.selectedTab = gBrowser.tabs.at(-1); await sleep(500)", self.site.url)
        for busy in (False, True):
            self.js("document.getElementById('vela-downloads-button').hidden = !args[0]", busy)
            for width in (480, 640, 760, 900, 1280, 1920, 2560):
                with self.subTest(downloads=busy, width=width):
                    self.size(width)
                    out = self.js("""const box = s => document.querySelector(s).getBoundingClientRect(); const wide = innerWidth;
                      const outside = ['#vela-spaces-button', '#vela-new-tab', '#vela-all-tabs-button', '#vela-minimize', '#vela-maximize', '#vela-close', '#back-button', '#urlbar', '#vela-hub-button', '#PanelUI-menu-button']
                        .filter(s => { const r = box(s); return !r.width || r.left < -0.5 || r.right > wide + 0.5 || r.bottom > innerHeight + 0.5; });
                      const tab = box('.vela-tab[selected]'), row = box('#vela-tabs'), page = gBrowser.selectedBrowser.getBoundingClientRect(), bar = box('#nav-bar');
                      const controls = ['#vela-new-tab', '#vela-all-tabs-button', '#vela-minimize', '#vela-maximize', '#vela-close'].map(box);
                      return { outside, seen: tab.left >= row.left - 1 && tab.right <= row.right + 1, share: page.width / wide, over: controls.some((r, i) => i && r.left < controls[i - 1].right - 0.5),
                        under: page.top - bar.bottom, urlbar: box('#urlbar').width };""")
                    self.assertEqual(out["outside"], [])
                    self.assertTrue(out["seen"], "the selected tab is out of sight")
                    self.assertFalse(out["over"], "the window's buttons lie over each other")
                    self.assertEqual(out["share"], 1, "the page does not have the whole window")
                    self.assertGreaterEqual(out["under"], -1)
                    self.assertGreater(out["urlbar"], 180)

    def test_what_opens_lies_over_the_page_and_inside_the_window(self):
        page = "const r = gBrowser.selectedBrowser.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]"
        for width in (480, 700, 1280):
            self.size(width)
            before = self.js(page)
            for name in ("spaces", "hub", "downloads", "devices"):
                with self.subTest(width=width, flyout=name):
                    self.panel(name)
                    self.assertEqual(self.js(page), before)
                    box = self.js("const r = document.querySelector('#vela-flyout > browser').getBoundingClientRect(), d = velaFlyout.page; return [r.x, r.right, innerWidth, d.documentElement.scrollWidth - d.documentElement.clientWidth]")
                    self.assertGreaterEqual(box[0], -1)
                    self.assertLessEqual(box[1], box[2] + 1)
                    self.assertLessEqual(box[3], 0)
        self.size(1280)

    def test_bookmarks_and_history_are_firefoxs_and_there_only_when_asked_for(self):
        self.size(1280)
        for name in ("bookmarks", "history"):
            self.assertFalse(self.js("return SidebarController.isOpen"))
            self.js("document.getElementById('vela-menu-' + args[0]).doCommand()", name)
            self.wait("return SidebarController.isOpen && SidebarController.browser.contentDocument?.readyState === 'complete'", name)
            self.js("document.getElementById('vela-menu-' + args[0]).doCommand(); await sleep(200)", name)

    def test_the_sidebar_is_gone_with_its_settings(self):
        self.assertEqual(self.js("return [Boolean(document.getElementById('vela-rail')), gBrowser.selectedBrowser.getBoundingClientRect().x, document.getElementById('navigator-toolbox').getBoundingClientRect().width]"), [False, 0, 0])
        out = self.js("""Services.prefs.setStringPref('vela.rail.items', '["home"]'); Services.prefs.setStringPref('vela.apps.pinned', '["mneme"]');
          const other = OpenBrowserWindow(); await new Promise(r => other.addEventListener('load', r, { once: true }));
          for (let n = 0; n < 80 && !other.document.documentElement.hasAttribute('vela-ready'); n++) await sleep(100);
          other.close(); return ['vela.rail.items', 'vela.apps.pinned'].map(name => Services.prefs.prefHasUserValue(name))""")
        self.assertEqual(out, [False, False])

    def test_tabs_drag_with_the_mouse_and_pinned_tabs_stay_together(self):
        self.size(1280)
        self.js(ADD + "for (const each of ['a', 'b', 'c']) add(args[0] + '/' + each); await sleep(900)", self.site.url)
        order = lambda: [each.rsplit("/", 1)[-1] for each in self.tabs() if each.startswith(self.site.url)]
        def lands(wanted):
            for _ in range(40):
                if order() == wanted:
                    return
                self.js("await sleep(75)")
            self.assertEqual(order(), wanted)
        lands(["a", "b", "c"])
        spots = self.js(AT + "return [...document.querySelectorAll('.vela-tab')].slice(-3).map(at)")
        self.vela.drag(spots[0][:2], (spots[2][0] + 10, spots[2][1]))
        lands(["b", "c", "a"])
        self.assertEqual(self.js("return [...document.querySelectorAll('.vela-tab')].filter(e => e.style.translate).length"), 0)
        self.vela.drag((spots[2][0], spots[2][1]), (spots[1][0] - 10, spots[1][1]))
        lands(["b", "a", "c"])
        # A pinned tab leads the row, and nothing can be dropped before it.
        self.js("gBrowser.pinTab(gBrowser.visibleTabs.find(t => t.linkedBrowser.currentURI.spec.endsWith('/b'))); await sleep(500)")
        spots = self.js(AT + "return [...document.querySelectorAll('.vela-tab')].map(at)")
        self.vela.drag(spots[-1][:2], (spots[0][0] - 20, spots[0][1]))
        self.assertTrue(self.js("return gBrowser.visibleTabs.filter(t => !t.closing)[0].pinned"))

    def test_a_tab_let_go_on_the_page_stands_beside_it_and_the_button_ends_it(self):
        self.size(1280)
        self.js(ADD + "for (const each of ['a', 'b']) add(args[0] + '/' + each); await sleep(900); gBrowser.selectedTab = gBrowser.tabs.find(t => t.linkedBrowser.currentURI.spec.endsWith('/a')); await sleep(300)", self.site.url)
        spot = self.js(AT + "return [...document.querySelectorAll('.vela-tab')].slice(-1).map(at)[0]")
        page = self.js("const box = gBrowser.tabpanels.getBoundingClientRect(); return [mozInnerScreenX + box.right - 200, mozInnerScreenY + box.top + box.height / 2]")
        self.vela.drag(spot[:2], page)
        names = "gZenViewSplitter._data.map(d => [d.gridType, ...d.tabs.map(t => t.linkedBrowser.currentURI.spec.slice(-2))])"
        self.wait(f"return {names}.length", "the split view")
        self.assertEqual(self.js(f"return {names}"), [["vsep", "/a", "/b"]])
        self.assertEqual(self.js("return [document.getElementById('vela-split-button').hasAttribute('vela-on'), document.querySelectorAll('.vela-group--split').length, Boolean(document.getElementById('vela-split-zone'))]"), [True, 1, False])
        # The room between the pages sizes them, and each page has a whole edge inside its own room.
        middle = self.js("const box = document.querySelector('.zen-split-view-splitter').getBoundingClientRect(); return [mozInnerScreenX + box.x + box.width / 2, mozInnerScreenY + box.y + box.height / 2, box.width]")
        self.assertEqual(middle[2], 8)
        widths = "[...document.querySelectorAll('[zen-split=\"true\"]')].map(e => Math.round(e.getBoundingClientRect().width))"
        before = self.js(f"return {widths}")
        self.vela.drag(middle[:2], [middle[0] - 150, middle[1]])
        self.wait(f"const now = {widths}; return Math.abs(now[0] - args[0]) > 100", "the pages' new sizes", before[0])
        self.assertTrue(self.js("""return [...document.querySelectorAll('[zen-split="true"]')].every(each => { const out = each.getBoundingClientRect(), page = each.querySelector('.browserContainer').getBoundingClientRect();
          return page.top - out.top === 8 && page.left - out.left === 4 && out.right - page.right === 4 && out.bottom - page.bottom === 4; })"""))
        self.js("""const menu = document.getElementById('vela-split-menu'); menu.openPopup(document.getElementById('vela-split-button'), 'after_end'); await sleep(300);
          menu.activateItem([...menu.children].find(each => each.label === 'End split view')); await sleep(500)""")
        self.assertEqual(self.js("return [gZenViewSplitter._data.length, document.querySelectorAll('.vela-group--split').length]"), [0, 0])

    def test_tabs_sleep_unless_pinned_or_with_something_typed(self):
        self.js(ADD + "for (const each of ['a', 'b', 'c']) add(args[0] + '/' + each); await sleep(900); gBrowser.pinTab(gBrowser.tabs.find(t => t.linkedBrowser.currentURI.spec.endsWith('/c'))); await sleep(200)", self.site.url)
        asleep = """const { VelaSleep } = ChromeUtils.importESModule('chrome://browser/content/vela/VelaSleep.sys.mjs');
          await VelaSleep.look(Date.now() + args[0] * 60000); return gBrowser.tabs.filter(t => t.hasAttribute('pending')).length"""
        self.assertEqual(self.js(asleep, 60), 0)
        self.assertEqual(self.js(asleep, 130), 2)
        self.wait("return document.querySelectorAll('.vela-tab[vela-asleep]').length === 2", "both sleeping tabs' icons")

    def test_address_results_stand_by_kind(self):
        self.js(ADD + """add(args[0] + '/a'); await sleep(700);
          const { PlacesUtils } = ChromeUtils.importESModule('resource://gre/modules/PlacesUtils.sys.mjs');
          await PlacesUtils.history.insertMany(['one', 'two'].map(each => ({ url: `https://rigging-${each}.example/`, title: `Rigging ${each}`, visits: [{ date: new Date() }] })));
          await PlacesUtils.history.insert({ url: args[0] + '/a', title: 'Rigging here', visits: [{ date: new Date() }] });
          gURLBar.focus(); gURLBar.search('rigging');""", self.site.url)
        self.wait("return document.querySelector('.urlbarView-row[vela-kind=\"Bookmarks and history\"]')", "the named results")
        kinds = self.js("return [...document.querySelectorAll('.urlbarView-row[vela-kind]')].map(e => e.getAttribute('vela-kind'))")
        self.assertEqual(len(kinds), len(set(kinds)))
        self.js("gURLBar.view.close(); gURLBar.value = ''; await sleep(200)")

    def test_tabs_by_keyboard_and_what_assistive_technology_reads(self):
        self.js(ADD + "add(args[0] + '/a'); await sleep(700); document.querySelector('.vela-tab[selected]').focus()", self.site.url)
        self.vela.key("key", "Right")
        self.wait("return gBrowser.selectedBrowser.currentURI.spec.endsWith('/a')", "the next tab")
        read = self.js("return [document.getElementById('vela-tabs').getAttribute('role'), ...[...document.querySelectorAll('.vela-tab')].map(e => [e.getAttribute('role'), e.getAttribute('aria-selected'), e.getAttribute('tabindex'), Boolean(e.getAttribute('aria-label'))].join())]")
        self.assertEqual(read[0], "tablist")
        self.assertEqual(sorted(read[1:]), ["tab,false,-1,true", "tab,true,0,true"])
        self.wait("return document.activeElement === document.querySelector('.vela-tab[selected]')", "the keyboard to stay in the row")
        self.vela.key("key", "Delete")
        self.wait("return gBrowser.selectedTab === firstTab", "the tab to close")

    def test_a_tabs_own_menu_opens_with_its_names(self):
        self.js(ADD + "add(args[0] + '/a'); await sleep(700)", self.site.url)
        x, y, *_ = self.js(AT + "return at(document.querySelectorAll('.vela-tab')[1])")
        self.vela.click(x, y, 3)
        self.wait("return document.getElementById('tabContextMenu').state === 'open'", "the tab's menu")
        nameless = self.js("await sleep(300); return [...document.querySelectorAll('#tabContextMenu > :is(menu, menuitem)')].filter(e => e.getBoundingClientRect().height && !e.getAttribute('label')).map(e => e.id)")
        self.assertEqual(nameless, [])
        self.assertTrue(self.js("return TabContextMenu.contextTab.linkedBrowser.currentURI.spec.endsWith('/a')"))

    def test_a_containers_tab_shows_its_color_and_says_its_name(self):
        out = self.js("""const made = ContextualIdentityService.create("Banking", "dollar", "green");
          const add = id => gBrowser.addTab(args[0], { userContextId: id, triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({ userContextId: id }) });
          add(made.userContextId); add(0); await sleep(900);
          const [held, plain] = [...document.querySelectorAll('.vela-tab')].slice(-2);
          const line = getComputedStyle(held, '::after');
          return [parseFloat(line.width) > held.clientWidth / 2 && line.opacity === '1' && parseFloat(line.bottom) === 0, line.height, line.backgroundColor === getComputedStyle(plain, '::after').backgroundColor,
            held.getAttribute('aria-label'), plain.hasAttribute('vela-container')]""", self.site.url)
        self.assertEqual(out[:3], [True, "2px", False])
        self.assertTrue(out[3].endswith(", Banking"), out[3])
        self.assertFalse(out[4])

    def test_the_list_of_all_tabs_finds_and_opens_one(self):
        self.js(ADD + "for (const each of ['north', 'south']) add(args[0] + '/' + each); await sleep(900); document.getElementById('vela-all-tabs-button').doCommand(); await sleep(400)", self.site.url)
        self.assertEqual(self.js("return document.activeElement.id"), "vela-tab-search")
        self.vela.key("type", "south")
        self.wait("return [...document.querySelectorAll('.vela-all-tabs-row')].filter(e => e.getBoundingClientRect().height).length === 1", "one result")
        self.vela.key("key", "Return")
        self.wait("return gBrowser.selectedBrowser.currentURI.spec.endsWith('/south')", "the tab it found")

    # ---------- The flyout ----------
    def test_downloads_shows_what_really_happened(self):
        self.panel("downloads")
        self.js("""const { Downloads } = ChromeUtils.importESModule('resource://gre/modules/Downloads.sys.mjs'); const list = await Downloads.getList(Downloads.PUBLIC);
          for (const [url, name] of [[args[0] + '/two', 'menu.html'], ['http://127.0.0.1:9/none', 'nowhere.zip']]) {
            const each = await Downloads.createDownload({ source: url, target: PathUtils.join(PathUtils.profileDir, name) }); await list.add(each); await each.start().catch(() => {}); }
          await sleep(500)""", self.site.url)
        self.assertFalse(self.js("return document.getElementById('vela-downloads-button').hidden"), "no sign of a download")
        rows = self.js("return [...velaFlyout.page.querySelectorAll('.v-item')].map(e => e.querySelector('.v-item__text').innerText)")
        self.assertEqual(len(rows), 2)
        self.assertTrue(any(row.startswith("nowhere.zip") and "Couldn’t download" in row for row in rows), rows)
        self.assertTrue(any(row.startswith("menu.html") and "36 bytes" in row for row in rows), rows)
        self.js("[...velaFlyout.page.querySelectorAll('button')].find(e => e.textContent === 'Clear finished').click(); await sleep(400)")
        self.assertEqual(self.js("return [velaFlyout.page.querySelectorAll('.v-item').length, await IOUtils.exists(PathUtils.join(PathUtils.profileDir, 'menu.html'))]"), [0, True])

    def test_vela_keeps_its_one_layout_and_its_button_shows_the_space_in_use(self):
        self.js("Services.prefs.setBoolPref('zen.view.sidebar-expanded', true); Services.prefs.setBoolPref('zen.view.use-single-toolbar', true); await sleep(600)")
        self.assertGreater(self.js("return document.getElementById('urlbar').getBoundingClientRect().width"), 300)
        mark = "return document.querySelector('.vela-space-mark').textContent"
        self.js("window.firstSpace = gZenWorkspaces.activeWorkspace; window.other = (await gZenWorkspaces.createAndSaveWorkspace('Trip 2')).uuid; await gZenWorkspaces.changeWorkspaceWithID(other); await sleep(500)")
        self.assertEqual(self.js(mark), "T2")
        self.js("await gZenWorkspaces.changeWorkspaceWithID(firstSpace); await sleep(500)")
        self.assertNotEqual(self.js(mark), "T2")
        self.js("await gZenWorkspaces.removeWorkspace(other); gBrowser.selectedTab = firstTab; await sleep(400)")

    def test_workspaces_can_be_made_renamed_entered_and_deleted(self):
        self.panel("spaces")
        self.js("window.firstSpace = gZenWorkspaces.activeWorkspace; velaFlyout.focus(); [...velaFlyout.page.querySelectorAll('button')].find(e => e.textContent === 'New space').click()")
        self.wait("return velaFlyout.page.querySelector('.v-field') && velaFlyout.page.activeElement?.className === 'v-field'", "the name field")
        self.vela.key("type", "Travel")
        self.vela.key("key", "Return")
        self.wait("return gZenWorkspaces.getWorkspaces().some(space => space.name === 'Travel')", "its name")
        self.js("const d = velaFlyout.page; [...d.querySelectorAll('.v-item__open')].find(e => e.innerText.includes('Travel')).click(); await sleep(900)")
        self.assertFalse(self.js("return velaFlyout.isOpen"), "choosing a space leaves the list open")
        self.assertIn("Travel", self.js("return document.getElementById('vela-spaces-button').getAttribute('aria-label')"))
        self.js("""const all = gZenWorkspaces.getWorkspaces(), travel = all.find(space => space.name === 'Travel'); await gZenWorkspaces.changeWorkspaceWithID(firstSpace); await gZenWorkspaces.removeWorkspace(travel.uuid);
          gBrowser.selectedTab = firstTab; await sleep(500)""")
        self.panel("spaces")
        self.assertEqual(self.js("return velaFlyout.page.querySelectorAll('.v-list .v-item').length"), 1)

    def test_the_browsers_own_panels_take_the_colors_in_use(self):
        (self.vela.config / "gtk-3.0").mkdir(exist_ok=True)
        sheet = self.vela.config / "gtk-3.0" / "gtk.css"
        sheet.write_text(gtk_block(DARK))
        try:
            self.wait("return document.documentElement.hasAttribute('vela-desktop-palette')", "ProairetOS's colors")
            for name in ("history", "bookmarks"):
                self.js("document.getElementById('vela-menu-' + args[0]).doCommand(); await sleep(700)", name)
                same = self.js("const read = root => getComputedStyle(root).getPropertyValue('--vela-layer').trim(); return [read(document.documentElement), read(SidebarController.browser.contentDocument.documentElement)]")
                self.assertEqual(same[0], same[1])
        finally:
            sheet.unlink()
            self.wait("return !document.documentElement.hasAttribute('vela-desktop-palette')", "the colors to go")

    # ---------- The new tab page ----------
    def home(self):
        self.js("gBrowser.selectedTab = gBrowser.addTrustedTab('about:newtab'); await sleep(600)")
        for _ in range(40):
            if self.vela.page("return Boolean(document.querySelector('.top-sites-list li'))"):
                return
            self.js("await sleep(150)")
        self.fail("The new tab page has no shortcuts.")

    def test_the_new_tab_page_fits_every_width(self):
        self.js("Services.prefs.setBoolPref('vela.home.continue', true)" + ";" + ADD + "const gone = add(args[0] + '/closed'); await sleep(700); gBrowser.removeTab(gone); await sleep(300)", self.site.url)
        self.home()
        for width in (480, 640, 900, 1280, 1920, 2560):
            self.size(width)
            out = self.vela.page("""const box = s => document.querySelector(s)?.getBoundingClientRect(); const tiles = [...document.querySelectorAll('.top-sites-list > li')].map(e => e.getBoundingClientRect()).filter(r => r.width);
              return [document.documentElement.scrollWidth - document.documentElement.clientWidth, new Set(tiles.map(r => Math.round(r.top))).size, tiles.length, box('.vela-resume')?.width ?? 0, innerWidth, Math.max(...tiles.map(r => r.right))]""")
            with self.subTest(width=width):
                self.assertLessEqual(out[0], 0, "the page scrolls sideways")
                self.assertLess(out[1], out[2], "the shortcuts stand in one column")
                self.assertGreater(out[3], 200)
                self.assertLessEqual(out[5], out[4])
        self.size(1280)

    def test_the_new_tab_page_has_no_news_and_nothing_sponsored(self):
        self.home()
        self.assertEqual(self.vela.page("return [...document.querySelectorAll('.ds-card, .sponsored-label, .ad-banner-wrapper, .weather, .wallpaper-feature-highlight')].filter(e => e.getBoundingClientRect().height).length"), 0)
        self.assertEqual(self.js("""return ['showSponsored', 'showSponsoredTopSites', 'feeds.section.topstories', 'feeds.system.topstories', 'system.showWeather'].filter(name => Services.prefs.getBoolPref('browser.newtabpage.activity-stream.' + name, false))"""), [])

    def test_continue_browsing_opens_what_was_closed(self):
        self.js(ADD + "const gone = add(args[0] + '/reopen-me'); await sleep(700); gBrowser.removeTab(gone); await sleep(300)", self.site.url)
        self.home()
        self.assertFalse(self.vela.page("return Boolean(document.querySelector('.vela-resume'))"), "shown without being chosen")
        self.js("Services.prefs.setBoolPref('vela.home.continue', true); await sleep(700)")
        self.assertIn("reopen-me", self.vela.page("return document.querySelector('.vela-resume')?.innerText ?? ''"))
        self.vela.page("document.querySelector('.vela-resume button').click()")
        self.wait("return gBrowser.visibleTabs.some(t => t.linkedBrowser.currentURI.spec.endsWith('/reopen-me') || t.label.includes('reopen-me'))", "the tab to come back")

    def test_the_wallpaper_is_asked_for_only_once_chosen(self):
        try:
            self.home()
            self.assertFalse((self.vela.shared / "want-wallpaper").exists())
            self.vela.can("answer", "capture", "note-text", "long", "sync", "wallpaper")
            shutil.copy(Path(__file__).with_name("wallpaper.jpg"), self.vela.shared / "wallpaper.jpg")
            self.js("Services.prefs.setBoolPref('vela.home.wallpaper', true); await sleep(1500)")
            self.assertTrue((self.vela.shared / "want-wallpaper").exists())
            self.assertTrue(self.vela.page("return document.documentElement.hasAttribute('vela-wallpaper')"))
            self.js("Services.prefs.setBoolPref('vela.home.wallpaper', false); await sleep(700)")
            self.assertFalse((self.vela.shared / "want-wallpaper").exists())
            self.assertFalse(self.vela.page("return document.documentElement.hasAttribute('vela-wallpaper')"))
        finally:
            self.vela.can("answer", "capture", "note-text", "long", "sync")
            for name in ("wallpaper.jpg", "want-wallpaper"):
                (self.vela.shared / name).unlink(missing_ok=True)

    def test_what_is_coming_up_shows_on_the_new_tab_page_only_once_chosen(self):
        self.vela.can("answer", "sync", "today")
        want, today = self.vela.shared / "want-today", self.vela.shared / "today.json"
        try:
            self.home()
            self.assertFalse(want.exists())
            self.js("Services.prefs.setBoolPref('vela.home.upcoming', true); await sleep(500)")
            self.assertTrue(want.exists())
            now = int(time.time() * 1000)
            today.write_text(json.dumps({"format": 1, "at": now, "account": "signed-in", "whole": True, "next": [{"title": "Dentist", "start": now + 60000, "end": now + 3600000}]}))
            time.sleep(1.5)
            self.assertIn("Dentist", self.vela.page("return document.querySelector('.vela-widget--day')?.innerText ?? ''"))
            self.js("Services.prefs.setBoolPref('vela.home.upcoming', false); await sleep(500)")
            self.assertFalse(want.exists())
            self.assertFalse(self.vela.page("return Boolean(document.querySelector('.vela-widget--day'))"))
        finally:
            today.unlink(missing_ok=True)
            self.vela.can("answer", "capture", "note-text", "long", "sync")

    def test_the_background_is_chosen_on_the_page(self):
        self.vela.can("answer", "wallpaper")
        path = json.dumps(str(Path(__file__).with_name("wallpaper.jpg")))
        try:
            self.js(f"await IOUtils.copy({path}, PathUtils.join(PathUtils.profileDir, 'vela-background.jpg')); gBrowser.selectedTab = gBrowser.addTrustedTab('about:newtab'); await sleep(1500)")
            self.vela.page("document.querySelector('.open-customization-button').click(); return 1")
            self.js("await sleep(700)")
            self.vela.page("document.querySelector('#vela-background [data-id=picture]').click(); return 1")
            self.js("await sleep(900)")
            self.assertTrue(self.vela.page("return document.documentElement.hasAttribute('vela-wallpaper')"))
            self.assertLessEqual(int(self.vela.page("return getComputedStyle(document.documentElement).getPropertyValue('--vela-veil')").strip().rstrip("%")), 34)
            self.vela.page("document.querySelector('#vela-background [data-id=color]').click(); return 1")
            self.js("await sleep(700)")
            self.assertFalse(self.vela.page("return document.documentElement.hasAttribute('vela-wallpaper')"))
        finally:
            self.js("Services.prefs.clearUserPref('vela.home.picture'); await IOUtils.remove(PathUtils.join(PathUtils.profileDir, 'vela-background.jpg'), { ignoreAbsent: true })")
            self.vela.can("answer", "capture", "note-text", "long", "sync")

    def test_the_address_bar_asks_proairetos_only_once_turned_on_and_never_in_private(self):
        self.vela.can("answer", "search")
        asked = self.vela.shared / "search.json"
        look = "window.gURLBar.focus(); window.gURLBar.search('garden'); await sleep(700)"
        try:
            self.js(look)
            self.assertFalse(asked.exists())
            self.js("Services.prefs.setBoolPref('vela.search.proairetos', true); " + look)
            value = json.loads(asked.read_text())
            self.assertEqual(value["words"], "garden")
            (self.vela.shared / "found.json").write_text(json.dumps({"format": 1, "id": value["id"], "rows": [{"id": "1", "title": "Garden fence", "label": "To do", "app": "proairetos"}]}))
            self.assertIn("Garden fence", self.js("await sleep(700); return [...gURLBar.view.panel.querySelectorAll('[vela-kind=ProairetOS]')].map(row => row.innerText).join()"))
            asked.unlink()
            self.js("const other = OpenBrowserWindow({ private: true }); await sleep(2000); other.gURLBar.focus(); other.gURLBar.search('garden'); await sleep(700); other.close()")
            self.assertFalse(asked.exists())
        finally:
            self.js("Services.prefs.clearUserPref('vela.search.proairetos'); gURLBar.view.close(); gURLBar.handleRevert()")
            asked.unlink(missing_ok=True)
            self.vela.can("answer", "capture", "note-text", "long", "sync")

    def test_the_new_tab_page_scrolls_and_its_widgets_are_arranged(self):
        self.vela.can("answer", "sync", "today", "capture-kinds")
        names = ["vela.home.upcoming", "vela.home.capture"]
        order = lambda: self.vela.page("return [...document.querySelectorAll('.vela-widgets > [data-column]')].map(b => [...b.querySelectorAll('.vela-widget')].map(c => c.className.split('--')[1]).join())")
        box = lambda q: self.vela.page("const r = document.querySelector(arguments[0]).getBoundingClientRect(); return [r.x, r.y, r.width, r.height]", q)
        kept = lambda: json.loads(self.js("return Services.prefs.getStringPref('vela.home.layout') || 'null'"))
        try:
            self.size(1280)
            self.home()
            self.js("for (const name of args[0]) Services.prefs.setBoolPref(name, true); await sleep(500)", names)
            (self.vela.shared / "today.json").write_text(json.dumps({"format": 1, "at": int(time.time() * 1000), "account": "signed-in", "whole": True, "next": []}))
            time.sleep(1.5)
            # Firefox pinned the search field once the page had scrolled a little, which made the page shorter and jump back.
            self.vela.page("const long = document.createElement('div'); long.id = 'long'; long.style.cssText = 'order: 2; flex: none; height: 3000px'; document.querySelector('main').append(long); scrollTo(0, 0); return 1")
            tall = self.vela.page("return document.scrollingElement.scrollHeight")
            for top in (60, 400, 1500):
                self.vela.page("scrollTo({ top: arguments[0], behavior: 'instant' }); return 1", top)
                time.sleep(0.3)
                self.assertEqual(self.vela.page("return [Math.round(scrollY), document.scrollingElement.scrollHeight]"), [top, tall])
            self.vela.page("document.getElementById('long').remove(); scrollTo(0, 0); return 1")
            self.assertEqual(order(), ["day,capture"])
            left, top = self.js("const r = gBrowser.selectedBrowser.getBoundingClientRect(); return [mozInnerScreenX + r.x, mozInnerScreenY + r.y]")
            title, first = box(".vela-widget--capture header"), box(".vela-widget--day")
            self.vela.drag((left + title[0] + 40, top + title[1] + 10), (left + first[0] + 60, top + first[1] + 6))
            time.sleep(0.8)
            self.assertEqual(order(), ["capture,day"])
            self.assertEqual(kept()["columns"][0], ["capture", "day"])
            edge = box(".vela-widget--day .vela-edge")
            tall = box(".vela-widget--day")[3]
            self.vela.drag((left + edge[0] + 50, top + edge[1] + 6), (left + edge[0] + 50, top + edge[1] + 66))
            time.sleep(0.6)
            self.assertAlmostEqual(box(".vela-widget--day")[3], tall + 60, delta=3)
            self.assertAlmostEqual(kept()["heights"]["day"], tall + 60, delta=3)
            self.vela.page("document.querySelector('.vela-widget--day .vela-more').click(); [...document.querySelectorAll('.vela-menu button')].find(b => b.textContent === 'Move right').click(); return 1")
            time.sleep(0.6)
            self.assertEqual(order(), ["capture", "day"])
        finally:
            (self.vela.shared / "today.json").unlink(missing_ok=True)
            self.js("for (const name of [...args[0], 'vela.home.layout']) Services.prefs.clearUserPref(name)", names)
            self.vela.can("answer", "capture", "note-text", "long", "sync")

    # ---------- Private windows, and windows that close ----------
    def test_a_private_window_shows_and_keeps_nothing(self):
        self.js("Services.prefs.setBoolPref('vela.home.continue', true)")
        self.js("window.other = OpenBrowserWindow({ private: true }); await new Promise(r => other.addEventListener('load', r, { once: true }))")
        self.wait("return other.document.documentElement.getAttribute('vela-ready')", "the private window")
        out = self.js("""const b = other.gBrowser, tab = b.addTab(args[0] + '/secret-page', { triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({}) });
          await sleep(900); b.removeTab(tab); await sleep(300);
          const open = async name => { other.velaFlyout.close(); await sleep(150); other.velaShow(name); await sleep(700); return other.velaFlyout.page.body.innerText; };
          return { closed: JSON.stringify(await ChromeUtils.importESModule('chrome://browser/content/vela/VelaHome.sys.mjs').closedTabs(window)), workspaces: await open('spaces'), devices: await open('devices'),
            lead: other.document.getElementById('vela-tabstrip-lead').hidden, hub: other.document.getElementById('vela-hub-button').hidden };""", self.site.url)
        self.assertNotIn("secret-page", out["closed"])
        self.assertIn("Private windows", out["workspaces"])
        self.assertIn("Private windows", out["devices"])
        self.assertTrue(out["lead"] and out["hub"])

    def test_a_closed_window_stops_everything_of_velas(self):
        # Counting windows still in memory says nothing here: under automation Zen's own are kept too.
        out = self.js("""const other = OpenBrowserWindow(); await new Promise(r => other.addEventListener('load', r, { once: true }));
          for (let n = 0; n < 80 && !other.document.documentElement.hasAttribute('vela-ready'); n++) await sleep(100);
          other.velaShow('hub'); await sleep(500);
          const root = other.document.documentElement; let changes = 0;
          const had = Boolean(other.document.getElementById('vela-hub-button')); other.close(); await sleep(600);
          const watch = new MutationObserver(all => { changes += all.length; }); watch.observe(root, { attributes: true, subtree: true, childList: true });
          for (const name of ['vela.hub.show', 'vela.mods.menus', 'vela.capture.button', 'vela.theme.test']) { Services.prefs.setBoolPref(name, !Services.prefs.getBoolPref(name, true)); }
          await sleep(500); for (const name of ['vela.hub.show', 'vela.mods.menus', 'vela.capture.button', 'vela.theme.test']) Services.prefs.clearUserPref(name);
          await sleep(300); watch.disconnect();
          return { had, left: ['vela-tabstrip', 'vela-flyout', 'vela-hub-button', 'vela-tab-hover'].filter(id => other.document.getElementById(id)), changes };""")
        self.assertEqual(out, {"had": True, "left": [], "changes": 0})


if __name__ == "__main__":
    unittest.main(verbosity=2)
