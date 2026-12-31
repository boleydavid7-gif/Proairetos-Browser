#!/usr/bin/env python3
"""An installed website's own window in the real browser: only the page, one window a site, and the browser's tabs untouched.
python3 scripts/test/test_sites.py <patched release folder>"""
import os
import re
import subprocess
import sys
import time
import unittest
from pathlib import Path

from vela_browser import FakeApp, Site, Vela

APP = Path(sys.argv.pop()) if __name__ == "__main__" and len(sys.argv) > 1 else Path(".vela-preview/app")
SITE = "web-0a1b2c3d-0000-4000-8000-000000000001"
OPEN = """const { VelaSites } = ChromeUtils.importESModule('chrome://browser/content/vela/VelaSites.sys.mjs');
  window.site = await VelaSites.open({ id: args[0], url: args[1], name: 'Soup' });
  for (let n = 0; n < 80 && !site.document.documentElement.hasAttribute('vela-ready'); n++) await sleep(100);
  for (let n = 0; n < 80 && site.gBrowser.contentTitle === ''; n++) await sleep(100);
  await sleep(400);"""


def windows(vela) -> list[tuple[str, str]]:
    """Every window on the screen: its class and title."""
    env = {**os.environ, "DISPLAY": vela.display}
    run = lambda *words: subprocess.run(["xdotool", *words], env=env, capture_output=True, text=True).stdout
    found = {kind: run("search", "--onlyvisible", "--class", f"^{kind}$").split() for kind in ("vela", f"vela-site-{SITE}")}
    return [(kind, run("getwindowname", each).strip()) for kind, all in found.items() for each in all]


class Sites(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fake = FakeApp().__enter__()
        cls.site = Site().__enter__()
        cls.vela = Vela(APP)
        cls.manager = subprocess.Popen(["openbox"], env={**os.environ, "DISPLAY": cls.vela.display}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(0.6)

    @classmethod
    def tearDownClass(cls):
        cls.vela.close()
        cls.manager.terminate()
        cls.site.__exit__()

    def setUp(self):
        self.js, self.wait = self.vela.js, self.vela.wait
        self.js(OPEN, SITE, self.site.url + "/")

    def tearDown(self):
        self.js("window.site = null; for (const other of Services.wm.getEnumerator('navigator:browser')) if (other !== window) other.close(); await sleep(400)")
        self.assertEqual(self.vela.errors(), [])

    def test_only_the_page_is_in_the_window(self):
        out = self.js("""const d = site.document, page = site.gBrowser.selectedBrowser.getBoundingClientRect();
          return { page: [page.x, page.y, page.width, page.height].map(Math.round), inner: [site.innerWidth, site.innerHeight], title: d.title,
            own: d.documentElement.hasAttribute('customtitlebar'), strip: Boolean(d.getElementById('vela-tabstrip')), bar: d.getElementById('vela-site-bar').hidden,
            mode: site.gBrowser.selectedBrowser.browsingContext.displayMode, seen: d.elementFromPoint(20, 6)?.id || d.elementFromPoint(20, 6)?.localName }""")
        self.assertEqual(out["page"], [0, 0, *out["inner"]])
        self.assertEqual((out["title"], out["own"], out["strip"], out["bar"], out["mode"]), ("Lentil soup", False, False, True, "standalone"))
        self.assertEqual(out["seen"], "browser")
        self.assertIn((f"vela-site-{SITE}", "Lentil soup"), windows(self.vela))

    def test_opening_it_again_brings_the_same_window(self):
        out = self.js("""const { VelaSites } = ChromeUtils.importESModule('chrome://browser/content/vela/VelaSites.sys.mjs');
          const again = await VelaSites.open({ id: args[0], url: args[1] });
          const [a, b] = await Promise.all([1, 2].map(() => VelaSites.open({ id: 'web-2', url: args[1] })));
          return [again === site, a === b, [...Services.wm.getEnumerator('navigator:browser')].length]""", SITE, self.site.url + "/")
        self.assertEqual(out, [True, True, 3])

    def test_another_site_says_whose_it_is_and_the_way_back(self):
        other = self.site.url.replace("127.0.0.1", "localhost") + "/two"
        self.js("site.gBrowser.selectedBrowser.fixupAndLoadURIString(args[0], { triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({}) })", other)
        self.wait("return !site.document.getElementById('vela-site-bar').hidden", "the other site's name")
        out = self.js("""await sleep(500); const bar = site.document.getElementById('vela-site-bar'), page = site.gBrowser.selectedBrowser.getBoundingClientRect();
          return [bar.firstChild.textContent, bar.lastChild.textContent, Math.round(page.y)]""")
        self.assertEqual(out, ["Not secure · " + re.sub("^http://|/two$", "", other), "Back to Soup", 36])
        self.js("site.document.querySelector('#vela-site-bar button').click()")
        self.wait("return site.document.getElementById('vela-site-bar').hidden && site.document.title === 'Lentil soup'", "the app again")

    def test_a_new_tab_goes_to_the_browser(self):
        out = self.js("""const before = gBrowser.tabs.length; site.openTrustedLinkIn(args[0], 'tab'); await sleep(900);
          return [site.gBrowser.tabs.length, gBrowser.tabs.length - before]""", self.site.url + "/two")
        self.assertEqual(out, [1, 1])

    def test_a_question_shows_in_the_window(self):
        out = self.js("""site.focus(); await sleep(300);
          site.PopupNotifications.show(site.gBrowser.selectedBrowser, 'vela-test', 'Allow the camera?', null, { label: 'Allow', accessKey: 'A', callback() {} }, null, {});
          for (let n = 0; n < 40 && site.PopupNotifications.panel.state !== 'open'; n++) await sleep(100);
          const r = site.PopupNotifications.panel.getOuterScreenRect(), out = [site.PopupNotifications.panel.state, r.x >= site.screenX - 40 && r.y >= site.screenY - 40 && r.y < site.screenY + 200];
          site.PopupNotifications.panel.hidePopup(); return out""")
        self.assertEqual(out, ["open", True])

    def test_a_bad_address_opens_nothing(self):
        out = self.js("""const { siteAddress } = ChromeUtils.importESModule('chrome://browser/content/vela/VelaSites.sys.mjs');
          return ['javascript:alert(1)', 'file:///etc/passwd', 'https://a:b@site.example/', 'about:config', '', null].map(each => siteAddress(each))""")
        self.assertEqual(out, [None] * 6)


class Start(unittest.TestCase):
    """The command itself, with a profile kept between starts, as on a person's computer."""

    def test_starting_for_a_site_opens_only_it_and_keeps_the_browsers_tabs(self):
        tabs = """return [...Services.wm.getEnumerator('navigator:browser')].filter(w => !w.document.documentElement.hasAttribute('taskbartab'))
          .map(w => w.gBrowser.tabs.map(t => URL.parse(t.linkedBrowser.currentURI.spec)?.pathname).filter(each => each === '/two' || each === '/three'))"""
        with FakeApp(), Site() as site:
            vela = Vela(APP, prefs={"browser.startup.page": 3, "browser.sessionstore.resume_from_crash": True})
            bus = subprocess.Popen(["dbus-daemon", "--session", "--nofork", "--print-address"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
            try:
                env = {**os.environ, "DISPLAY": vela.display, "XDG_RUNTIME_DIR": str(vela.runtime), "XDG_CONFIG_HOME": str(vela.config), "LIBGL_ALWAYS_SOFTWARE": "1",
                       "MOZ_REMOTE_ALLOW_SYSTEM_ACCESS": "1", "MOZ_DISABLE_AUTO_SAFE_MODE": "1", "no_proxy": "127.0.0.1,localhost",
                       "DBUS_SESSION_BUS_ADDRESS": bus.stdout.readline().strip()}
                env.pop("WAYLAND_DISPLAY", None)
                # A named profile, as a person has: a second start is handed to the Vela already running.
                (vela.config / "zen").mkdir(exist_ok=True)
                (vela.config / "zen/profiles.ini").write_text(f"[Profile0]\nName=kept\nIsRelative=0\nPath={vela.profile}\nDefault=1\n\n[General]\nStartWithLastProfile=1\nVersion=2\n")
                program = next(each for each in (APP / "vela", APP / "zen") if each.exists())
                start = lambda *words: subprocess.Popen([str(program), "-P", "kept", "--name", "vela", "--class", "vela", *words], env=env,
                                                        stdout=vela.output, stderr=subprocess.STDOUT, start_new_session=True)
                asked = ["--vela-site", SITE, "--vela-site-url", site.url + "/", "--vela-site-name", "Soup"]
                vela.js("""for (const each of ['/two', '/three']) gBrowser.addTab(args[0] + each, { triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({}) });
                  await sleep(2500)""", site.url)
                vela.command("Marionette:Quit", {"flags": ["eAttemptQuit"]})
                vela.process.wait(20)

                vela.process = start("--marionette", *asked)
                vela._connect()
                vela.wait("return document.title === 'Lentil soup'", "the website")
                time.sleep(1.5)
                self.assertEqual(vela.js(tabs), [])
                # The browser opened after it has its tabs back, and again once it was closed beside the website.
                for _ in range(2):
                    start().wait(20)
                    vela.wait(tabs.replace("return ", "return (", 1) + ").flat().length === 2", "the browser's tabs")
                    self.assertEqual(vela.js(tabs), [["/two", "/three"]])
                    time.sleep(1.5)
                    vela.js("for (const w of Services.wm.getEnumerator('navigator:browser')) if (!w.document.documentElement.hasAttribute('taskbartab')) w.close(); await sleep(1500)")
                # Asked for again while Vela runs, the website has one window still.
                start(*asked).wait(20)
                time.sleep(1.5)
                self.assertEqual(vela.js("return [...Services.wm.getEnumerator('navigator:browser')].length"), 1)
            finally:
                vela.close()
                bus.terminate()
                bus.wait(5)


if __name__ == "__main__":
    unittest.main(verbosity=2)
