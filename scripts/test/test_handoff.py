#!/usr/bin/env python3
"""What Vela hands to ProairetOS and what a browsing space keeps, in the real browser:
python3 scripts/test/test_handoff.py <patched release folder>"""
import json
import sys
import threading
import time
import unittest
from pathlib import Path

from vela_browser import FakeApp, Site, Vela

APP = Path(sys.argv.pop()) if len(sys.argv) > 1 else Path(".vela-preview/app")
HANDOFF = "const { VelaHandoff } = ChromeUtils.importESModule('chrome://browser/content/vela/VelaHandoff.sys.mjs');"
SPACES = "const { VelaSpaces } = ChromeUtils.importESModule('chrome://browser/content/vela/VelaSpaces.sys.mjs'); await VelaSpaces.ready(); const id = gZenWorkspaces.activeWorkspace;"


class Handoff(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fake, cls.site = FakeApp().__enter__(), Site().__enter__()
        cls.vela = Vela(APP)
        cls.vela.can("answer", "capture", "note-text", "long", "sync", "capture-kinds", "today", "notepad", "files", "calendar", "websites", "sync-now", "history")
        cls.vela.js("gBrowser.selectedTab = gBrowser.addTab(args[0], { triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({}) }); await sleep(900)", cls.site.url)

    @classmethod
    def tearDownClass(cls):
        cls.vela.close(), cls.site.__exit__(), cls.fake.__exit__()

    def answer(self, value: dict, seen: list):
        def run():
            for _ in range(80):
                for file in self.vela.shared.glob("ask-*.json"):
                    seen.append(json.loads(file.read_text()))
                    file.unlink()
                    (self.vela.shared / file.name.replace("ask-", "asked-")).write_text(json.dumps({"format": 1, **value}))
                    return
                time.sleep(0.1)
        threading.Thread(target=run, daemon=True).start()

    def test_words_reach_notepad_and_a_refusal_is_said(self):
        seen = []
        self.answer({"done": True}, seen)
        self.assertIsNone(self.vela.js(HANDOFF + "return VelaHandoff.note('A page', 'Words')"))
        self.assertEqual(seen, [{"format": 1, "what": "note", "name": "A page", "text": "Words"}])
        self.answer({"done": False, "reason": "locked"}, seen)
        self.assertIn("locked", self.vela.js(HANDOFF + "return VelaHandoff.website('A', 'https://example.org/')"))

    def test_a_page_goes_to_an_app_that_was_added_and_to_no_other(self):
        seen = []
        every = ("answer", "capture", "note-text", "long", "sync", "capture-kinds", "today", "notepad", "files", "calendar", "websites", "sync-now", "history")
        self.vela.can(*every, "send", send=("event", "recipe", "shell"))
        try:
            self.assertEqual(self.vela.js(HANDOFF + "return VelaHandoff.targets()"), ["event", "recipe"])
            self.vela.js("window.sent = gBrowser.addTab(args[0], { triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({}) }); gBrowser.selectedTab = sent; await sleep(1200); window.dispatchEvent(new Event('activate')); await sleep(300)", self.site.url + "/recipe")
            self.assertEqual(self.vela.js("return velaCommands().filter(each => each.id.startsWith('send-') && !each.disabled && !each.hidden).map(each => each.label)"), ["Send page to Calendar (event)", "Send page to Soma (recipe)"])
            self.answer({"done": True}, seen)
            self.assertIsNone(self.vela.js(HANDOFF + "return VelaHandoff.send('recipe', gBrowser.selectedBrowser)"))
            self.answer({"done": False, "reason": "nothing"}, seen)
            self.assertEqual(self.vela.js(HANDOFF + "return VelaHandoff.send('recipe', gBrowser.selectedBrowser, 'Only these')"), "No recipe was found here.")
            self.answer({"done": True}, seen)
            self.assertIsNone(self.vela.js(HANDOFF + "return VelaHandoff.sendLink('recipe', gBrowser.selectedBrowser, 'https://me:secret@example.org/stew', 'Stew')"))
            self.assertTrue(self.vela.js(HANDOFF + "return VelaHandoff.sendLink('recipe', gBrowser.selectedBrowser, 'javascript:1')"))
            self.assertTrue(self.vela.js(HANDOFF + "return VelaHandoff.sendLink('bill', gBrowser.selectedBrowser, 'https://example.org/')"))
            whole, words, link = seen
            self.assertEqual(link, {"format": 1, "what": "send", "to": "recipe", "url": "https://example.org/stew", "title": "Stew", "link": True})
            self.assertEqual((whole["to"], whole["title"], whole["site"], whole["selected"], whole["url"]), ("recipe", "Soup page", "Kitchen", False, self.site.url + "/recipe"))
            self.assertEqual(json.loads(whole["data"][0])["name"], "Soup")
            self.assertIn("Boil it.", whole["text"])
            self.assertNotIn("Not shown", whole["text"])
            self.assertEqual((words["text"], words["data"], words["selected"]), ("Only these", [], True))
            self.vela.js("Services.prefs.setBoolPref('vela.proairetos.send', false)")
            self.assertEqual(self.vela.js(HANDOFF + "return VelaHandoff.targets()"), [])
        finally:
            self.vela.js("Services.prefs.clearUserPref('vela.proairetos.send'); gBrowser.removeTab(sent)")
            self.vela.can(*every)

    def test_install_from_the_first_menu_after_desktop_start(self):
        seen = []
        self.vela.can("answer")
        self.vela.js("window.dispatchEvent(new Event('activate')); await sleep(300)")
        self.vela.can("answer", "websites", "website-options")
        try:
            # Use a secure address without contacting a site outside the test.
            self.vela.js("""
              window.installBrowser = gBrowser.selectedBrowser;
              Object.defineProperty(installBrowser, 'currentURI', { configurable: true, value: Services.io.newURI('https://example.org/app') });
              await PanelUI.show()""")
            self.vela.wait("""return PanelUI.mainView.querySelector('[label="Install this website"]')?.getClientRects().length""", "Install this website")
            self.assertEqual(self.vela.js("""return [...PanelUI.mainView.querySelectorAll('toolbarbutton')].map(b => b.label)
              .filter(label => ['New Blank Window', 'New Little Window', 'Vela settings', 'Security and privacy', 'Settings'].includes(label))"""), ["Settings"])
            def show_dialog():
                self.vela.js("""PanelUI.mainView.querySelector('[label="Install this website"]').doCommand(); PanelUI.hide()""")
                self.vela.wait("return !!velaFlyout.page?.querySelector('#site-badge')", "website editor")
            show_dialog()
            self.vela.js("velaFlyout.page.querySelector('.v-actions button').click(); await sleep(350)")
            self.assertFalse(list(self.vela.shared.glob("ask-*.json")))
            self.vela.js("await PanelUI.show(); await sleep(350)")
            show_dialog()
            self.answer({"done": True}, seen)
            self.vela.js("""const d = velaFlyout.page;
              d.querySelector('#site-name').value = 'Study desk';
              d.querySelector('#site-badge').value = '📚';
              d.querySelector('[role=switch]').click();
              d.querySelector('button[type=submit]').click()""")
            self.vela.wait("""return gNotificationBox.getNotificationWithValue('vela-notice')?.messageText?.textContent.includes('App Center')""", "installation confirmation")
            self.assertEqual([(item["name"], item["badge"], item["pinned"]) for item in seen], [("Study desk", "📚", False)])
            self.assertEqual([(item["what"], item["url"]) for item in seen], [("website", "https://example.org/app")])
        finally:
            self.vela.js("PanelUI.hide(); delete installBrowser.currentURI; delete window.installBrowser")
            self.vela.can("answer", "capture", "note-text", "long", "sync", "capture-kinds", "today", "notepad", "files", "calendar", "websites", "sync-now", "history")

    def test_invalid_install_addresses_never_reach_the_desktop(self):
        for url in ("http://example.org", "https://name@example.org", "https://example.org/" + "x" * 2048):
            self.assertTrue(self.vela.js(HANDOFF + "return VelaHandoff.website('A', args[0])", url))
        self.assertFalse(list(self.vela.shared.glob("ask-*.json")))

    def test_groups_show_in_the_row_and_fold(self):
        self.vela.js("""const make = () => gBrowser.addTrustedTab('about:blank', { skipAnimation: true });
          window.pair = [make(), make()]; gBrowser.addTabGroup(pair, { label: 'Trip', color: 'blue', insertBefore: pair[0] }); await sleep(500)""")
        state = "return [document.querySelector('.vela-group')?.getAttribute('aria-label'), document.querySelectorAll('.vela-tab[vela-grouped]:not([vela-leaving])').length]"
        self.assertEqual(self.vela.js(state), ["Trip, 2 tabs", 2])
        self.vela.js("document.querySelector('.vela-group').click(); await sleep(700)")
        self.assertEqual(self.vela.js(state), ["Trip, 2 tabs", 0])
        self.vela.js("document.querySelector('.vela-group').click(); await sleep(500)")

    def test_a_space_keeps_websites_and_a_note(self):
        self.vela.js(SPACES + "await VelaSpaces.add(id, 'sites', { url: 'https://example.org/', title: 'Example' }); await VelaSpaces.add(id, 'sites', { url: 'javascript:1', title: 'No' }); await VelaSpaces.set(id, 'note', 'Tickets')")
        self.assertEqual(self.vela.js(SPACES + "return [VelaSpaces.of(id).sites.map(s => s.url), VelaSpaces.of(id).note]"), [["https://example.org/"], "Tickets"])
        self.vela.js("velaShow('spaces'); await sleep(700); velaFlyout.page.querySelector('.v-item__actions button').click(); await sleep(500)")
        shown = self.vela.js("return [velaFlyout.page.body.innerText, velaFlyout.page.getElementById('space-note').value]")
        self.assertIn("Example", shown[0])
        self.assertEqual(shown[1], "Tickets")
        self.vela.js("velaFlyout.close()")

    def test_zz_nothing_of_vela_failed(self):
        self.assertEqual(self.vela.errors(), [])


if __name__ == "__main__":
    unittest.main()
