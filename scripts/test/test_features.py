#!/usr/bin/env python3
"""The reading list and notes, the page's tools and its site's settings, the command bar, keys and the first page, in the
real browser: python3 scripts/test/test_features.py <patched release folder>"""
import json
import sys
import threading
import time
import unittest
from pathlib import Path

from vela_browser import FakeApp, Site, Vela

APP = Path(sys.argv.pop()) if len(sys.argv) > 1 else Path(".vela-preview/app")
module = lambda name: f"const {{ {name} }} = ChromeUtils.importESModule('chrome://browser/content/vela/{name}.sys.mjs');"
READING = module("VelaReading") + "await VelaReading.ready();"
SITE = module("VelaSite") + "const browser = gBrowser.selectedBrowser;"
PANEL = "const panel = document.querySelector('#vela-flyout > browser').contentWindow; const until = async run => { for (let i = 0; i < 60; i++) { if (panel.document.body?.dataset.ready && run()) return true; await sleep(50); } throw new Error('not there'); }; "
ACCOUNT = "c" * 32


class Mneme:
    """ProairetOS's side of the reading list (velaBridge.cjs and velaReading.ts), kept in memory."""
    def __init__(self, shared: Path):
        self.shared, self.entries, self.asks, self.account, self.on = shared, {}, [], ACCOUNT, True
        threading.Thread(target=self._run, daemon=True).start()

    def give(self):
        path = self.shared / "reading.json"
        path.with_suffix(".tmp").write_text(json.dumps({"format": 1, "at": int(time.time() * 1000), "state": "ready", "account": self.account, "entries": list(self.entries.values())}))
        path.with_suffix(".tmp").rename(path)

    def _run(self):
        while self.on:
            for file in self.shared.glob("ask-*.json"):
                ask = json.loads(file.read_text())
                self.asks.append(ask)
                if "remove" in ask:
                    self.entries.pop(ask["remove"], None)
                else:
                    self.entries[ask["put"]["id"]] = ask["put"]
                self.give()
                file.unlink()
                (self.shared / file.name.replace("ask-", "asked-")).write_text('{"format":1,"done":true}')
            time.sleep(0.05)


class Features(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fake, cls.site = FakeApp().__enter__(), Site().__enter__()
        cls.vela = Vela(APP, prefs={"vela.first.done": False})
        cls.first = cls.vela.js("await sleep(2000); return [gBrowser.selectedBrowser.currentURI.spec, gBrowser.contentDocument?.title ?? gBrowser.selectedBrowser.contentTitle, Services.prefs.getBoolPref('vela.first.done')]")
        cls.vela.js("gBrowser.selectedTab = gBrowser.addTab(args[0], { triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({}) }); await sleep(900)", cls.site.url)

    @classmethod
    def tearDownClass(cls):
        cls.vela.close(), cls.site.__exit__(), cls.fake.__exit__()

    def test_1_a_new_profile_is_shown_the_first_page_once(self):
        self.assertEqual(self.first, ["about:vela#welcome", "Welcome to Vela", True])
        self.assertEqual(self.vela.js("const other = OpenBrowserWindow(); await new Promise(r => other.addEventListener('load', r, { once: true })); await sleep(2500); const at = other.gBrowser.tabs.some(t => t.linkedBrowser.currentURI.spec.startsWith('about:vela')); other.close(); await sleep(300); return at"), False)

    def test_2_a_sites_choices_hold_and_leave_with_it(self):
        read = "[browser.browsingContext.prefersColorSchemeOverride, browser.audioMuted, VelaSite.read(browser)?.permissions.find(p => p.id === 'geo').value]"
        go = "browser.fixupAndLoadURIString(args[0], { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() }); await sleep(900);"
        self.assertEqual(self.vela.js(SITE + "VelaSite.setScheme(browser, 'dark'); VelaSite.setQuiet(browser, true); VelaSite.setPermission(browser, 'geo', 'block'); return " + read), ["dark", True, "block"])
        self.assertEqual(self.vela.js(SITE + go + "return " + read, "about:blank"), ["none", False, None])
        self.assertEqual(self.vela.js(SITE + go + "return " + read, self.site.url), ["dark", True, "block"])
        self.assertEqual(self.vela.js(SITE + "VelaSite.setScheme(browser, 'none'); VelaSite.setQuiet(browser, false); VelaSite.setPermission(browser, 'geo', 'ask'); return " + read), ["none", False, "ask"])

    def test_3_a_page_and_a_note_are_kept_without_an_account(self):
        self.vela.js("await velaRead(); await velaRead()")
        self.assertEqual(self.vela.js(READING + "return VelaReading.list('page').map(e => e.url)"), [self.site.url + "/"])
        self.vela.js("velaShow('reading', { note: true }); await sleep(300);" + PANEL + "await until(() => panel.document.getElementById('note-words')); panel.document.getElementById('note-words').value = 'Ask about the bus'; panel.document.querySelector('form').requestSubmit(); await sleep(400); velaFlyout.close()")
        self.assertEqual(self.vela.js(READING + "return VelaReading.list('note').map(e => [e.note, e.url])"), [["Ask about the bus", None]])
        self.assertFalse((self.vela.shared / "want-reading").exists())
        self.assertEqual(self.vela.js(READING + "return [await VelaReading.save({ url: 'https://me:secret@example.org/' }), await VelaReading.save({ url: 'file:///etc/passwd' })]"), [None, None])

    def test_4_turned_on_they_are_kept_in_mneme_and_changes_go_both_ways(self):
        self.vela.can("answer", "reading")
        mneme = Mneme(self.vela.shared)
        try:
            mneme.give()
            self.vela.js("Services.prefs.setBoolPref('vela.reading.sync', true)")
            self.vela.wait(READING + "return VelaReading.status.state === 'ready' && VelaReading.list('note').every(e => !e.dirty && e.account)", "the first pass")
            self.assertEqual({(each["kind"], each["title"] or each["note"]) for each in mneme.entries.values()}, {("page", next(e["title"] for e in mneme.entries.values() if e["kind"] == "page")), ("note", "Ask about the bus")})
            # What is only known here never goes along.
            self.assertTrue(all(set(ask["put"]) == {"id", "kind", "url", "title", "note", "addedAt", "readAt", "updatedAt"} for ask in mneme.asks))
            note = next(each for each in mneme.entries.values() if each["kind"] == "note")
            mneme.entries[note["id"]] = {**note, "note": "Changed in Mneme", "updatedAt": note["updatedAt"] + 60000}
            mneme.give()
            self.vela.wait(READING + "return VelaReading.list('note')[0].note === 'Changed in Mneme'", "the change from Mneme")
            page = next(each for each in mneme.entries.values() if each["kind"] == "page")
            self.vela.js(READING + "window.back = await VelaReading.remove(args[0])", page["id"])
            time.sleep(1.5)
            self.assertNotIn(page["id"], mneme.entries)
            self.vela.js("await back(); await sleep(1500)")
            self.assertIn(page["id"], mneme.entries)
            # Another account neither sees these nor is given them.
            asked = len(mneme.asks)
            mine, mneme.entries, mneme.account = mneme.entries, {}, "d" * 32
            mneme.give()
            self.vela.wait(READING + "return VelaReading.list('note').length === 0", "another account")
            self.assertEqual(len(mneme.asks), asked)
            mneme.entries, mneme.account = mine, ACCOUNT
            mneme.give()
            self.vela.wait(READING + "return VelaReading.list('note').length === 1 && VelaReading.list('page').length === 1", "the first account again")
        finally:
            mneme.on = False
            self.vela.js("Services.prefs.setBoolPref('vela.reading.sync', false); await sleep(300)")
        self.assertFalse((self.vela.shared / "want-reading").exists())

    def test_5_the_command_bar_opens_a_tab_by_its_name(self):
        self.vela.js("window.was = gBrowser.selectedTab; gBrowser.selectedTab = gBrowser.addTrustedTab('about:license'); await sleep(900); velaShow('commands'); await sleep(200)")
        rows = self.vela.js(PANEL + """await until(() => panel.document.querySelector('.v-command')); const field = panel.document.querySelector('.v-command');
          field.value = args[0]; field.dispatchEvent(new panel.Event('input')); const rows = [...panel.document.querySelectorAll('[role=option]')].map(e => e.textContent);
          field.dispatchEvent(new panel.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await sleep(500); return [rows, gBrowser.selectedTab === was, velaFlyout.isOpen]""", self.site.url.split("//")[1].split("/")[0])
        self.assertTrue(rows[0][-1].startswith("Search for"))
        self.assertEqual(rows[1:], [True, False], rows)

    def test_6_keys_are_given_taken_and_put_back(self):
        keys = module("VelaKeys")
        self.assertEqual(self.vela.js(keys + "return [VelaKeys.text(window, 'vela-key-commands'), VelaKeys.text(window, 'key_search')]"), ["Ctrl+K", ""])
        self.vela.js("velaSettings('keyboard'); await sleep(1200)")
        press = """const page = gBrowser.selectedBrowser.contentWindow, button = page.document.querySelector('[aria-label^="New note"]'); button.click();
          button.dispatchEvent(new page.KeyboardEvent('keydown', { key: args[0], code: args[1], ctrlKey: true, altKey: args[2], bubbles: true, cancelable: true })); await sleep(500);
          return [ChromeUtils.importESModule('chrome://browser/content/vela/VelaKeys.sys.mjs').VelaKeys.text(window, 'vela-key-note'), page.document.querySelector('dialog.v-dialog')?.textContent ?? '']"""
        self.assertEqual(self.vela.js(press, "n", "KeyN", True), ["Ctrl+Alt+N", ""])
        text, question = self.vela.js(press, "t", "KeyT", False)
        self.assertEqual(text, "Ctrl+Alt+N")
        self.assertIn("New tab uses these keys", question)
        self.assertEqual(self.vela.js(keys + "gBrowser.selectedBrowser.contentDocument.querySelector('dialog.v-dialog').close(); VelaKeys.reset('vela-key-note'); await sleep(200); return VelaKeys.text(window, 'vela-key-note')"), "")

    def test_7_a_private_window_keeps_and_shows_nothing_of_it(self):
        self.assertEqual(self.vela.js(READING + """const other = OpenBrowserWindow({ private: true }); await new Promise(r => other.addEventListener('load', r, { once: true })); await sleep(1800);
          other.gBrowser.selectedTab = other.gBrowser.addTrustedTab(args[0]); await sleep(900); const before = VelaReading.list('page').length;
          const shown = other.velaCommands().filter(c => ['save', 'note', 'reading', 'capture', 'hub'].includes(c.id) && !c.hidden).length;
          const answer = [VelaReading.pageIn(other), shown, await VelaReading.savePage(other), VelaReading.list('page').length - before, other.velaCommands().find(c => c.id === 'site').hidden ?? false]; other.close(); return answer""", self.site.url), [None, 0, None, 0, False])

    def test_zz_nothing_of_vela_failed(self):
        self.assertEqual(self.vela.errors(), [])


if __name__ == "__main__":
    unittest.main()
