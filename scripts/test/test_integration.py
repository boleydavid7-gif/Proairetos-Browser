#!/usr/bin/env python3
"""ProairetOS and Vela together, in the real browser: python3 scripts/test/test_integration.py <patched release folder>"""
import json
import sys
import time
import unittest
from pathlib import Path
from urllib.parse import parse_qs, unquote

from vela_browser import FakeApp, Site, Vela

APP = Path(sys.argv.pop()) if len(sys.argv) > 1 else Path(".vela-preview/app")
SOMA = "https://proairetos.com/soma/"
OPEN = """
const tab = gBrowser.addTab(args[0], { triggeringPrincipal: args[1] ? Services.scriptSecurityManager.createNullPrincipal({}) : Services.scriptSecurityManager.getSystemPrincipal() });
gBrowser.selectedTab = tab; window.testTab = tab;"""


class Integration(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fake = FakeApp().__enter__()
        cls.site = Site().__enter__()
        cls.vela = Vela(APP)
        cls.vela.js("window.firstTab = gBrowser.selectedTab")

    @classmethod
    def tearDownClass(cls):
        cls.vela.close()
        cls.site.__exit__()
        cls.fake.__exit__()

    def setUp(self):
        self.vela.mode("ok")
        self.vela.forget()
        # Two requests for one address within a moment are one launch, so each test starts with none remembered.
        self.vela.js("ChromeUtils.importESModule('chrome://browser/content/vela/VelaBridge.sys.mjs').VelaBridge._opening.clear(); window.testTab = null; Services.prefs.clearUserPref('vela.proairetos.openInApp')")

    def tearDown(self):
        self.vela.js("for (const tab of [...gBrowser.tabs].slice(1)) if (!tab.hasAttribute('zen-empty-tab') && !tab.closing && tab !== window.firstTab) gBrowser.removeTab(tab); await sleep(150)")

    def urls(self):
        return self.vela.js("return gBrowser.tabs.filter(t => !t.closing).map(t => t.linkedBrowser.currentURI.spec)")

    def test_a_page_opens_in_proairetos_and_its_tab_goes(self):
        before = len(self.urls())
        self.vela.js(OPEN, SOMA)
        self.vela.wait("return window.testTab.closing || !window.testTab.isConnected", "the tab to go")
        asked = self.vela.asked()
        self.assertEqual(len(asked), 1)
        self.assertEqual(asked[0][:2], ["--proairetos-session", f"--proairetos-open-url={SOMA}"])
        self.assertRegex(asked[0][2], r"^--proairetos-open-token=[0-9a-f]{32}$")
        self.assertEqual(len(self.urls()), before)

    def test_when_proairetos_does_not_open_it_vela_says_so_and_offers_the_page(self):
        for mode in ("fail", "silent"):
            self.vela.mode(mode)
            before = self.urls().count(SOMA)
            self.vela.js(OPEN, SOMA)
            self.vela.wait("return !!gNotificationBox.getNotificationWithValue('vela-notice')", "the line", seconds=12)
            self.assertEqual(self.urls().count(SOMA), before)
            self.vela.js("gNotificationBox.getNotificationWithValue('vela-notice').querySelector('button.notification-button, .notification-button').click(); await sleep(800)")
            self.assertIn(SOMA, self.urls())
            self.vela.js("gNotificationBox.getNotificationWithValue('vela-notice')?.close(); ChromeUtils.importESModule('chrome://browser/content/vela/VelaBridge.sys.mjs').VelaBridge._opening.clear()")
            self.setUp()

    def test_a_link_from_another_program_and_graphes_site_open_their_windows(self):
        for address in (SOMA, "https://writer.proairetos.com/"):
            self.vela.js("window.browserDOMWindow.openURI(Services.io.newURI(args[0]), null, Ci.nsIBrowserDOMWindow.OPEN_NEWTAB, Ci.nsIBrowserDOMWindow.OPEN_EXTERNAL, Services.scriptSecurityManager.createNullPrincipal({})); await sleep(1500)", address)
            self.assertNotIn(address, self.urls())
            self.assertIn(f"--proairetos-open-url={address}", self.vela.asked()[-1])

    def test_an_older_proairetos_that_never_answers_is_trusted(self):
        self.vela.can("sync")
        self.vela.mode("silent")
        try:
            self.vela.js(OPEN, SOMA)
            self.vela.wait("return window.testTab.closing || !window.testTab.isConnected", "the tab to go")
            self.assertEqual(len(self.vela.asked()[0]), 2)
        finally:
            self.vela.can("answer", "capture", "note-text", "long", "sync")

    def test_asking_twice_at_once_is_one_launch(self):
        self.vela.js("const { VelaBridge } = ChromeUtils.importESModule('chrome://browser/content/vela/VelaBridge.sys.mjs'); return Promise.all([VelaBridge.open(args[0]), VelaBridge.open(args[0])])", SOMA)
        self.assertEqual(len(self.vela.asked()), 1)

    def test_a_private_window_never_hands_a_page_over(self):
        result = self.vela.js("""
            const win = OpenBrowserWindow({ private: true });
            await new Promise(r => win.addEventListener("load", r, { once: true }));
            for (let i = 0; i < 80 && !win.document.documentElement.hasAttribute("vela-ready"); i++) await sleep(100);
            const tab = win.gBrowser.addTrustedTab(args[0]); win.gBrowser.selectedTab = tab;
            for (let i = 0; i < 60 && tab.linkedBrowser.currentURI.spec !== args[0]; i++) await sleep(100);
            const answer = [tab.linkedBrowser.currentURI.spec, Boolean(win.document.getElementById("vela-send-to-capture")), Boolean(win.document.getElementById("vela-save-to-mneme")),
                win.document.getElementById("vela-hub-button").hidden, win.document.getElementById("vela-capture-button").hidden, Boolean(win.document.getElementById("vela-menu-devices"))];
            win.close(); return answer;""", SOMA)
        self.assertEqual(result, [SOMA, False, False, True, True, False])
        self.assertEqual(self.vela.asked(), [])

    def test_a_page_that_moves_on_by_itself_opens_the_window_without_its_own_words(self):
        self.vela.js(OPEN, self.site.url + "/jump")
        self.vela.js("await sleep(1500)")
        self.assertNotIn(SOMA, self.urls())
        self.assertIn(f"--proairetos-open-url={SOMA}", self.vela.asked()[-1])
        self.assertNotIn("#", self.vela.asked()[-1][1])

    def test_turned_off_pages_stay_here(self):
        self.vela.js("Services.prefs.setBoolPref('vela.proairetos.openInApp', false)")
        self.vela.js(OPEN, SOMA)
        self.vela.wait("return window.testTab.linkedBrowser.currentURI.spec === args[0]", "the page in Vela", SOMA)
        self.assertEqual(self.vela.asked(), [])

    def test_addresses_are_checked(self):
        rows = self.vela.js("""
            const { VelaBridge } = ChromeUtils.importESModule('chrome://browser/content/vela/VelaBridge.sys.mjs');
            return args[0].map(each => VelaBridge.supports(each))""", [
            "https://proairetos.com/", "https://www.proairetos.com/calendar", "https://proairetos.com/mneme/#vela-page=1",
            "http://proairetos.com/", "https://proairetos.com.example.org/", "https://a:b@proairetos.com/", "https://proairetos.com:8443/",
            "https://proairetos.com/welcome/", "https://proairetos.com/a b", "https://proairetos.com/\n--flag", "https://proairetos.com/?x=" + "y" * 500, "javascript:1", "",
        ])
        self.assertEqual(rows, [True] * 3 + [False] * 10)

    # ---------- The page menu ----------
    def menu(self, target: str, command: str | None = None):
        """Right-clicks `target` in the page (selecting its words for `#words`) and gives back what Vela added."""
        self.vela.js(OPEN, self.site.url + "/", True)
        self.vela.wait("return window.testTab.linkedBrowser.currentURI.spec.startsWith(args[0]) && !window.testTab.hasAttribute('busy')", "the page", self.site.url)
        self.vela.command("Marionette:SetContext", {"value": "content"})
        try:
            handle = self.vela.command("WebDriver:GetWindowHandles")
            for each in handle:
                self.vela.command("WebDriver:SwitchToWindow", {"handle": each})
                if self.vela.command("WebDriver:GetCurrentURL")["value"] == self.site.url + "/":
                    break
            if target == "#words":
                self.vela.command("WebDriver:ExecuteScript", {"script": "getSelection().selectAllChildren(document.querySelector('#words'))", "args": []})
            box = self.vela.command("WebDriver:ExecuteScript", {"script": "const b = document.querySelector(arguments[0])?.getBoundingClientRect(); return b ? [b.x + 12, b.y + b.height / 2] : [400, 500]", "args": [target]})["value"]
        finally:
            self.vela.command("Marionette:SetContext", {"value": "chrome"})
        x, y = self.vela.js("const b = gBrowser.selectedBrowser.getBoundingClientRect(); return [mozInnerScreenX + b.x, mozInnerScreenY + b.y]")
        self.vela.js("window.testMenu = document.getElementById('contentAreaContextMenu')")
        self.vela.click(x + box[0], y + box[1], button=3)
        self.vela.wait("return window.testMenu.state === 'open'", "the page menu", seconds=6)
        return self.vela.js("""
            const rows = [...testMenu.children].filter(e => /^vela-/.test(e.id) && !e.hidden).map(e => e.getAttribute("label"));
            const item = args[0] && document.getElementById(args[0]);
            if (item?.localName === "menu") {
              item.openMenu(true); await sleep(500);
              rows.push(...[...item.menupopup.children].map(e => e.label)); item.menupopup.activateItem(item.menupopup.firstChild);
            } else if (item) testMenu.activateItem(item); else testMenu.hidePopup();
            await sleep(700); return rows;""", command)

    # ---------- Capture and the Hub ----------
    KINDS = ("answer", "capture", "note-text", "long", "sync", "capture-kinds", "today")

    def flyout(self, code, *args):
        return self.vela.js("const d = velaFlyout.page, find = words => [...d.querySelectorAll('button')].find(e => e.textContent === words);" + code, *args)

    def request(self):
        """The capture Vela handed over, once it is there."""
        for _ in range(60):
            found = sorted(self.vela.shared.glob("capture-*.json"))
            if found:
                return found[0].stem.removeprefix("capture-"), json.loads(found[0].read_text())
            time.sleep(0.1)
        self.fail("No capture was handed over.")

    def answer(self, token, **value):
        (self.vela.shared / f"capture-{token}.json").unlink()
        (self.vela.shared / f"captured-{token}.json").write_text(json.dumps({"format": 1, **value}))

    def test_a_link_goes_to_soma_where_proairetos_reads_links(self):
        try:
            self.vela.can(*self.KINDS, "send", send=("event", "recipe", "bill"))
            self.vela.js("window.dispatchEvent(new Event('activate')); await sleep(400)")
            self.assertNotIn("Send link to", self.menu("#link"))
            self.vela.can(*self.KINDS, "send", "send-link", send=("event", "recipe", "bill"))
            self.vela.js("window.dispatchEvent(new Event('activate')); await sleep(400)")
            rows = self.menu("#link", "vela-send-to-app")
            self.assertIn("Send link to", rows)
            self.assertEqual(rows[-1], "Soma (recipe)")
            self.assertNotIn("Oikonomia (bill)", rows)
            asks = list(self.vela.shared.glob("ask-*.json"))
            self.assertEqual(len(asks), 1)
            sent = json.loads(asks[0].read_text())
            asks[0].unlink()
            (self.vela.shared / asks[0].name.replace("ask-", "asked-")).write_text(json.dumps({"format": 1, "done": True}))
            self.assertEqual(sent, {"format": 1, "what": "send", "to": "recipe", "url": self.site.url + "/two", "title": "A second page", "link": True})
        finally:
            self.vela.can(*self.KINDS)
            self.vela.js("window.dispatchEvent(new Event('activate')); await sleep(300)")

    def test_a_selection_is_looked_over_then_kept_in_capture(self):
        self.vela.can(*self.KINDS)
        try:
            self.assertEqual(self.menu("#words", "vela-send-to-capture"), ["Capture selection", "Save selection to Mneme"])
            self.vela.wait("return velaFlyout.page?.body?.hasAttribute('data-ready')", "Capture")
            self.assertEqual(self.flyout("return [d.getElementById('title').value, d.getElementById('words').value]"), ["Lentil soup", "Soak the lentils overnight."])
            self.flyout("d.querySelector('[value=\"make-time\"]').click(); d.getElementById('title').value = 'Cook this'; d.getElementById('day').value = '2099-01-02'; d.getElementById('time').value = '18:30'; find('Save').click()")
            token, sent = self.request()
            self.assertEqual(sent, {"format": 1, "kind": "make-time", "title": "Cook this", "notes": f"Soak the lentils overnight.\n\n{self.site.url}/", "day": "2099-01-02", "time": "18:30"})
            # A refusal is said and nothing typed is lost; the same capture goes under the same name.
            self.answer(token, kept=False, reason="locked")
            self.vela.wait("return velaFlyout.page.querySelector('.v-status').textContent.includes('locked')", "the reason")
            self.flyout("find('Save').click()")
            again, _ = self.request()
            self.assertEqual(again, token)
            self.answer(token, kept=True)
            self.vela.wait("return velaFlyout.page?.body.innerText.includes('Saved to Capture')", "the confirmation")
            self.vela.wait("return !velaFlyout.isOpen", "Capture to close")
            self.assertEqual(list(self.vela.shared.glob("captur*")), [])
            self.assertEqual(self.vela.asked(), [])
        finally:
            self.vela.can("answer", "capture", "note-text", "long", "sync")

    def test_the_address_bar_captures_the_page_and_says_when_nothing_answers(self):
        self.vela.can(*self.KINDS)
        try:
            self.vela.js("return document.getElementById('vela-capture-button').hidden || Promise.reject('shown on Vela’s own page')")
            self.vela.js(OPEN, self.site.url + "/", True)
            self.vela.wait("return !document.getElementById('vela-capture-button').hidden && testTab.label === 'Lentil soup'", "the button")
            self.vela.js("document.getElementById('vela-capture-button').click()")
            self.vela.wait("return velaFlyout.page?.body?.hasAttribute('data-ready')", "Capture")
            self.flyout("find('Save').click()")
            self.assertIsNone(self.request()[1]["kind"])
            self.vela.wait("return velaFlyout.page.querySelector('.v-status').textContent.includes('wasn’t saved')", "the reason", seconds=14)
            self.assertEqual(list(self.vela.shared.glob("capture-*")), [], "left to be kept later without a word")
        finally:
            self.vela.js("velaFlyout.close()")
            self.vela.can("answer", "capture", "note-text", "long", "sync")

    def test_an_older_proairetos_gets_the_words_in_its_own_capture(self):
        self.menu("#words", "vela-send-to-capture")
        self.vela.wait("return velaFlyout.page?.body?.hasAttribute('data-ready')", "Capture")
        self.assertFalse(self.flyout("return Boolean(d.querySelector('[name=kind]'))"))
        self.flyout("find('Open in Proairetos').click()")
        self.vela.wait("return !velaFlyout.isOpen", "Capture to close")
        time.sleep(1)
        sent = self.vela.asked()[0][1].split("#capture=")[1]
        self.assertEqual(unquote(sent), f"Lentil soup\nSoak the lentils overnight.\n\n{self.site.url}/")

    def test_the_hub_asks_only_while_it_is_open_and_moves_nothing(self):
        self.vela.can(*self.KINDS)
        want, today = self.vela.shared / "want-today", self.vela.shared / "today.json"
        size = "const r = gBrowser.selectedBrowser.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]"
        try:
            self.assertFalse(want.exists())
            before = self.vela.js(size)
            self.vela.js("document.getElementById('vela-hub-button').doCommand()")
            self.vela.wait("return velaFlyout.page?.body?.hasAttribute('data-ready')", "the Hub")
            self.assertEqual(self.vela.js(size), before)
            self.assertTrue(want.exists())
            self.assertNotIn("Coming up", self.flyout("return d.body.innerText"), "shown before it was read")
            now = int(time.time() * 1000)
            said = lambda words: self.vela.wait("return velaFlyout.page.body.innerText.includes(args[0])", words, words)
            today.write_text(json.dumps({"format": 1, "at": now, "account": "signed-in", "whole": True, "next": [{"title": "Dentist", "start": now - 60000, "end": now + 3600000}]}))
            said("Dentist"); said("Until ")
            for value, words in (([], "Nothing in the next 24 hours."), (None, "Couldn’t read your schedule.")):
                time.sleep(0.05)
                today.write_text(json.dumps({"format": 1, "at": now, "account": "local", "whole": True, "next": value}))
                said(words)
            self.flyout("d.getElementById('quick').value = 'Buy lemons'; find('Save').click()")
            token, sent = self.request()
            self.assertEqual([sent["title"], sent["kind"]], ["Buy lemons", None])
            self.answer(token, kept=True)
            said("Saved to Capture")
            self.vela.key("key", "Escape")
            self.vela.wait("return !velaFlyout.isOpen", "Escape to close the Hub")
            time.sleep(0.4)
            self.assertFalse(want.exists())
        finally:
            self.vela.js("velaFlyout.close()")
            today.unlink(missing_ok=True)
            self.vela.can("answer", "capture", "note-text", "long", "sync")

    def test_a_link_goes_to_mneme(self):
        self.assertEqual(self.menu("#link", "vela-save-to-mneme"), ["Capture link", "Save link to Mneme", "Save link in Space"])
        note = parse_qs(self.vela.asked()[0][1].split("/mneme/#")[1])
        self.assertEqual(note, {"vela-page": ["1"], "title": ["A second page"], "url": [self.site.url + "/two"]})

    def test_the_page_goes_with_its_words(self):
        self.assertEqual(self.menu("html", "vela-save-to-mneme"), ["Capture page", "Save page to Mneme", "Save page in Space"])
        self.assertIn("title=Lentil%20soup", self.vela.asked()[0][1])

    def test_a_proairetos_link_offers_both_places(self):
        rows = self.menu("#app", "vela-link-in-vela")
        self.assertEqual(rows, ["Open link in ProairetOS", "Open link in Vela", "Capture link", "Save link to Mneme", "Save link in Space"])
        self.vela.wait("return gBrowser.selectedBrowser.currentURI.spec === args[0]", "Soma in Vela", SOMA)
        self.assertEqual(self.vela.asked(), [])

    def test_settings_share_the_browser_categories(self):
        self.vela.js(OPEN, "about:vela#security")
        self.vela.wait("return window.testTab.linkedBrowser.currentURI.spec.startsWith('about:preferences#privacy')", "native privacy settings")
        self.vela.js("velaSettings('tabs')")
        self.vela.wait("""const d = gBrowser.selectedBrowser.contentDocument;
          return d?.querySelector('[data-subcategory="vela-tabs"] input')?.getClientRects().length""", "sleeping tabs")
        self.assertEqual(self.vela.js("""
          const d = gBrowser.selectedBrowser.contentDocument;
          const rows = [...d.querySelectorAll('.vela-preferences label.v-row')].map(row => row.textContent);
          return [rows.filter(text => text.startsWith('Unload tabs not in use')).length,
            rows.filter(text => ['Shortcuts', 'Search', 'Offer to translate'].includes(text)).length,
            d.querySelectorAll('[data-subcategory="vela-security"]').length]"""), [1, 0, 0])
        self.vela.js("velaSettings('updates')")
        self.vela.wait("""const d = gBrowser.selectedBrowser.contentDocument;
          return d?.body.innerText.includes('Not checked')""", "Vela update status")
        self.vela.can("answer", vela={"state": "available", "version": "9.9-vela1", "at": int(time.time() * 1000)})
        try:
            self.vela.js("gBrowser.selectedBrowser.contentWindow.location.reload(); await sleep(1500)")
            self.vela.wait("return gBrowser.selectedBrowser.contentDocument.body.innerText.includes('9.9-vela1 is available')", "the update")
        finally:
            self.vela.can("answer", "capture", "note-text", "long", "sync")

    def test_a_permission_is_removed_and_comes_back(self):
        state = self.vela.js("""
            const { VelaSecurity } = ChromeUtils.importESModule('chrome://browser/content/vela/VelaSecurity.sys.mjs');
            const principal = Services.scriptSecurityManager.createContentPrincipalFromOrigin("https://example.org");
            Services.perms.addFromPrincipal(principal, "camera", Services.perms.DENY_ACTION);
            const mine = async () => (await VelaSecurity.permissions()).filter(each => each.site === "example.org").map(each => [each.label, each.state]);
            const [row] = (await VelaSecurity.permissions()).filter(each => each.site === "example.org");
            const first = await mine(); VelaSecurity.removePermission(row); const gone = await mine();
            VelaSecurity.restorePermission(row); const back = await mine(); VelaSecurity.removePermission(row);
            return [first, gone, back];""")
        self.assertEqual(state, [[["Use the camera", "Blocked"]], [], [["Use the camera", "Blocked"]]])

    def test_a_plain_page_reads_as_not_secure(self):
        self.vela.js(OPEN, self.site.url + "/two", True)
        self.vela.wait("return window.testTab.label === 'Second page'", "the page")
        rows = self.vela.js("return ChromeUtils.importESModule('chrome://browser/content/vela/VelaSecurity.sys.mjs').VelaSecurity.openSites(window)")
        self.assertEqual([(row["host"], row["state"], row["blocked"]) for row in rows], [("127.0.0.1", "not-secure", 0)])

    def test_zz_nothing_of_vela_failed(self):
        self.assertEqual(self.vela.errors(), [])


if __name__ == "__main__":
    unittest.main(verbosity=1)
