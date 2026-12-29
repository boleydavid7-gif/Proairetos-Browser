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

    def test_when_proairetos_fails_the_page_loads_here_once(self):
        self.vela.mode("fail")
        self.vela.js(OPEN, SOMA)
        self.vela.wait("return window.testTab.linkedBrowser.currentURI.spec === args[0]", "the page in Vela", SOMA)
        time.sleep(1)
        self.assertEqual(len(self.vela.asked()), 1)
        self.assertTrue(self.vela.js("return !window.testTab.closing"))

    def test_when_proairetos_gives_no_answer_the_page_loads_here(self):
        self.vela.mode("silent")
        self.vela.js(OPEN, SOMA)
        self.vela.wait("return window.testTab.linkedBrowser.currentURI.spec === args[0]", "the page in Vela", SOMA, seconds=12)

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
            const answer = [tab.linkedBrowser.currentURI.spec, Boolean(win.document.getElementById("vela-send-to-capture")), Boolean(win.document.getElementById("vela-save-to-mneme"))];
            win.close(); return answer;""", SOMA)
        self.assertEqual(result, [SOMA, False, False])
        self.assertEqual(self.vela.asked(), [])

    def test_a_site_cannot_open_proairetos_by_itself(self):
        self.vela.js(OPEN, self.site.url + "/jump")
        self.vela.wait("return window.testTab.linkedBrowser.currentURI.spec === args[0]", "the page in Vela", SOMA)
        self.assertEqual(self.vela.asked(), [])

    def test_turned_off_pages_stay_here(self):
        self.vela.js("Services.prefs.setBoolPref('vela.proairetos.openInApp', false)")
        self.vela.js(OPEN, SOMA)
        self.vela.wait("return window.testTab.linkedBrowser.currentURI.spec === args[0]", "the page in Vela", SOMA)
        self.assertEqual(self.vela.asked(), [])

    def test_reloading_a_page_kept_here_does_not_hand_it_over(self):
        self.vela.mode("fail")
        self.vela.js(OPEN, SOMA)
        self.vela.wait("return window.testTab.linkedBrowser.currentURI.spec === args[0]", "the page in Vela", SOMA)
        self.vela.mode("ok")
        self.vela.js("gBrowser.reloadTab(window.testTab); await sleep(1200)")
        self.assertEqual(len(self.vela.asked()), 1)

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
            if (item) testMenu.activateItem(item); else testMenu.hidePopup();
            await sleep(700); return rows;""", command)

    def test_the_selection_the_link_or_the_page_goes_to_capture(self):
        self.assertEqual(self.menu("#words", "vela-send-to-capture"), ["Send selection to Capture", "Save selection to Mneme"])
        sent = self.vela.asked()[0][1].split("#capture=")[1]
        self.assertEqual(unquote(sent), f"Soak the lentils overnight.\n{self.site.url}/")

    def test_a_link_goes_to_mneme(self):
        self.assertEqual(self.menu("#link", "vela-save-to-mneme"), ["Send link to Capture", "Save link to Mneme"])
        note = parse_qs(self.vela.asked()[0][1].split("/mneme/#")[1])
        self.assertEqual(note, {"vela-page": ["1"], "title": ["A second page"], "url": [self.site.url + "/two"]})

    def test_the_page_goes_with_its_words(self):
        self.assertEqual(self.menu("html", "vela-save-to-mneme"), ["Send page to Capture", "Save page to Mneme"])
        self.assertIn("title=Lentil%20soup", self.vela.asked()[0][1])

    def test_a_proairetos_link_offers_both_places(self):
        rows = self.menu("#app", "vela-link-in-vela")
        self.assertEqual(rows, ["Open link in ProairetOS", "Open link in Vela", "Send link to Capture", "Save link to Mneme"])
        self.vela.wait("return gBrowser.selectedBrowser.currentURI.spec === args[0]", "Soma in Vela", SOMA)
        self.assertEqual(self.vela.asked(), [])

    # ---------- Vela settings ----------
    def test_the_settings_page_shows_only_what_it_read(self):
        self.vela.js(OPEN, "about:vela#security")
        text = self.vela.wait("const d = window.testTab.linkedBrowser.contentDocument; return d?.querySelector('#page h1') && !/Reading…/.test(d.body.innerText) && d.body.innerText", "the page")
        for words in ("Security and privacy", "Firefox 160", "0 trackers blocked in the last 7 days", "Not checked", "Website permissions", "Data kept by sites"):
            self.assertIn(words, text)
        self.assertNotRegex(text, r"undefined|NaN|\[object|null")
        self.vela.can("answer", vela={"state": "available", "version": "9.9-vela1", "at": int(time.time() * 1000)})
        self.vela.js("window.testTab.linkedBrowser.contentWindow.location.reload(); await sleep(1500)")
        self.vela.wait("return window.testTab.linkedBrowser.contentDocument.body.innerText.includes('9.9-vela1 is available')", "the update")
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
