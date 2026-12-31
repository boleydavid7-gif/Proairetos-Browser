#!/usr/bin/env python3
"""Vela's design system in the real browser: colors that read, states that answer the system, and Firefox's own pages.
python3 scripts/test/test_design.py <patched release folder>"""
import sys
import unittest
from pathlib import Path

from vela_browser import FakeApp, Site, Vela, gtk_block

APP = Path(sys.argv.pop()) if len(sys.argv) > 1 else Path(".vela-preview/app")
PALETTES = {
    "Hearth, dark": {"page": "#17130f", "surface": "#211c16", "raised": "#2b241c", "text": "#f4e8d1", "accent": "#ebb25f"},
    "Harbor, light": {"page": "#e6eef0", "surface": "#f4f9fa", "raised": "#ffffff", "text": "#14242a", "accent": "#0f6b7a"},
}
# Contrast as WCAG counts it, of colors as the browser draws them (mixed over the surface they lie on).
CONTRAST = """
const canvas = document.createElementNS('http://www.w3.org/1999/xhtml', 'canvas'); canvas.width = canvas.height = 1; const paint = canvas.getContext('2d', { willReadFrequently: true });
const probe = document.createElementNS('http://www.w3.org/1999/xhtml', 'span'); document.body.append(probe);
const real = name => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };
const drawn = (...names) => { paint.clearRect(0, 0, 1, 1); for (const name of names) { paint.fillStyle = real(name); paint.fillRect(0, 0, 1, 1); } return [...paint.getImageData(0, 0, 1, 1).data].slice(0, 3); };
const light = color => color.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (ink, ...ground) => { const [a, b] = [light(drawn(...ground, ink)), light(drawn(...ground))].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05); };
"""


class Design(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fake = FakeApp().__enter__()
        cls.site = Site().__enter__()
        cls.vela = Vela(APP)
        cls.js, cls.wait = cls.vela.js, cls.vela.wait
        cls.sheet = cls.vela.config / "gtk-3.0" / "gtk.css"
        cls.sheet.parent.mkdir(exist_ok=True)
        cls.js("window.moveTo(0, 0); window.resizeTo(1280, 800); window.firstTab = gBrowser.selectedTab")

    @classmethod
    def tearDownClass(cls):
        cls.vela.close()
        cls.site.__exit__()

    def tearDown(self):
        self.palette(None)
        self.js("""for (const name of ['vela.theme.colors', 'ui.systemUsesDarkTheme', 'ui.prefersReducedMotion', 'ui.useAccessibilityTheme', 'browser.display.document_color_use']) Services.prefs.clearUserPref(name);
          gBrowser.selectedTab = firstTab; for (const tab of [...gBrowser.tabs]) if (tab !== firstTab && !tab.hasAttribute('zen-empty-tab')) gBrowser.removeTab(tab); await sleep(200)""")
        self.assertEqual(self.vela.errors(), [])

    def palette(self, colors):
        if colors:
            self.sheet.write_text(gtk_block(colors))
            self.wait("return getComputedStyle(document.documentElement).getPropertyValue('--lamplight-base').trim() === args[0]", "the palette", colors["page"])
        elif self.sheet.exists():
            self.sheet.unlink()
            self.wait("return !document.documentElement.hasAttribute('vela-desktop-palette')", "the palette to go")

    def test_words_read_on_every_surface_in_every_palette(self):
        def check(name):
            out = self.js(CONTRAST + """await sleep(150); const out = {};
              for (const ground of ['--vela-window', '--vela-layer', '--vela-surface']) {
                out['text on ' + ground] = [ratio('--vela-text', ground), 7]; out['muted on ' + ground] = [ratio('--vela-muted', ground), 4.5];
                out['text selected on ' + ground] = [ratio('--vela-text', ground, '--vela-selected-hover'), 7]; }
              out['ink on accent'] = [ratio('--vela-accent-ink', '--vela-accent'), args[0]]; out['ink on danger'] = [ratio('--vela-danger-ink', '--vela-danger'), 4.5];
              out['danger on layer'] = [ratio('--vela-danger', '--vela-layer'), 4.5];
              probe.remove(); return out;""", 3 if name.startswith("system") else 4.5)  # The system pairs its own accent with its ink.
            low = {what: round(found, 2) for what, (found, least) in out.items() if found < least}
            self.assertEqual(low, {}, name)
        for dark in (0, 1):
            self.js("Services.prefs.setIntPref('ui.systemUsesDarkTheme', args[0])", dark)
            for colors in ("system", "vela"):
                self.js("Services.prefs.setStringPref('vela.theme.colors', args[0])", colors)
                with self.subTest(colors=colors, dark=dark):
                    check(f"{colors} {dark}")
        self.js("Services.prefs.clearUserPref('vela.theme.colors')")
        for name, colors in PALETTES.items():
            with self.subTest(palette=name):
                self.palette(colors)
                check(name)

    def test_the_browsers_own_pages_and_dialogs_follow_and_websites_do_not(self):
        self.palette(PALETTES["Hearth, dark"])
        for address in ("about:preferences", "about:addons", "about:config", "about:vela#welcome"):
            with self.subTest(page=address):
                self.js("switchToTabHavingURI(args[0], true, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() }); await sleep(900)", address)
                same = self.js("const d = gBrowser.selectedBrowser.contentDocument, w = d.defaultView, read = (win, root) => win.getComputedStyle(root).getPropertyValue('--vela-accent').trim(); return [d.documentURI.startsWith(args[0]), read(window, document.documentElement), read(w, d.documentElement), w.getComputedStyle(d.documentElement).backgroundColor]", address)
                self.assertTrue(same[0])
                self.assertIn("lamplight" if "var(" in same[2] else same[1], same[2])
                # The window's own ground or the layer over it, whatever the palette makes of them.
                grounds = self.js("const probe = document.documentElement.appendChild(document.createElement('div')); const out = ['--vela-window', '--vela-layer'].map(name => { probe.style.backgroundColor = `var(${name})`; return getComputedStyle(probe).backgroundColor; }); probe.remove(); return out")
                self.assertIn(same[3], (*grounds, "rgba(0, 0, 0, 0)"))
        self.js("gBrowser.selectedTab = gBrowser.addTab(args[0], { triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({}) }); await sleep(900)", self.site.url)
        self.assertEqual(self.vela.page("const c = getComputedStyle(document.documentElement); return ['--vela-accent', '--vela-space-1', '--lamplight-base', '--button-min-height'].map(n => c.getPropertyValue(n)).join('')", match=self.site.url), "")

    def test_reduced_motion_and_high_contrast_answer_the_system(self):
        read = "await sleep(300); const c = getComputedStyle(document.querySelector('.vela-tab')), r = getComputedStyle(document.documentElement); return [r.getPropertyValue('--vela-steady').trim(), r.getPropertyValue('--vela-hairline').trim()]"
        self.assertEqual(self.js(read)[0], "200ms")
        self.js("Services.prefs.setIntPref('ui.prefersReducedMotion', 1)")
        self.assertEqual(self.js(read)[0], "0ms")
        # A high contrast theme asks for more contrast in the window; forced colors need the setting for pages as well.
        self.js("Services.prefs.setIntPref('ui.useAccessibilityTheme', 1)")
        self.assertIn("45%", self.js(read)[1])
        self.js("Services.prefs.setIntPref('browser.display.document_color_use', 2); await sleep(300)")
        forced = self.js("return [matchMedia('(forced-colors: active)').matches, getComputedStyle(document.documentElement).getPropertyValue('--vela-selected').trim()]")
        self.assertEqual(forced[1], "Highlight" if forced[0] else forced[1])
        print("forced colors reach the window:", forced[0])

    def test_every_control_shows_where_the_keyboard_is(self):
        bare = self.js("""const out = []; for (const id of ['vela-spaces-button', 'vela-hub-button', 'vela-new-tab', 'vela-all-tabs-button', 'vela-minimize', 'vela-close', 'reload-button', 'PanelUI-menu-button']) {
          const e = document.getElementById(id); if (!e.hasAttribute('tabindex')) e.setAttribute('tabindex', '-1'); Services.focus.setFocus(e, Services.focus.FLAG_BYKEY | Services.focus.FLAG_SHOWRING); await sleep(60);
          const shown = [e, ...e.querySelectorAll('*')].some(each => { const c = getComputedStyle(each); return c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) >= 2; }); if (!shown) out.push(id); }
          const tab = document.querySelector('.vela-tab[selected]'); Services.focus.setFocus(tab, Services.focus.FLAG_BYKEY | Services.focus.FLAG_SHOWRING); await sleep(60); if (getComputedStyle(tab).outlineStyle === 'none') out.push('tab'); return out;""")
        self.assertEqual(bare, [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
