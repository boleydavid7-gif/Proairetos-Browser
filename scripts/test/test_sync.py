#!/usr/bin/env python3
"""Two real browsers syncing through a stand-in for ProairetOS's page, which hands every device's copy to every device:
python3 scripts/test/test_sync.py <patched release folder>"""
import json
import sys
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from vela_browser import FakeApp, Site, Vela

APP = Path(sys.argv.pop()) if len(sys.argv) > 1 else Path(".vela-preview/app")
ACCOUNT = "a" * 32
MODULE = "const { VelaSync } = ChromeUtils.importESModule('chrome://browser/content/vela/VelaSync.sys.mjs'); const { bookmarks } = PlacesUtils;"
TREE = """
const read = async (guid) => (await PlacesUtils.promiseBookmarksTree(guid)).children?.map(c => c.children || c.type === "text/x-moz-place-container" ? { [c.title]: null, guid: c.guid } : c.title + "|" + c.uri) ?? [];
const all = async guid => { const out = []; for (const each of await read(guid)) { if (typeof each === "string") out.push(each); else { const [name] = Object.keys(each); out.push([name, await all(each.guid)]); } } return out; };
return all("toolbar_____");"""


class Account:
    """What ProairetOS's page does, without the sealing: keeps each device's copy and hands them all back."""

    def __init__(self, *devices: Vela):
        self.devices, self.copies = devices, {}

    def turn(self, state="ready", account=ACCOUNT) -> None:
        for each in self.devices:
            problem = each.js(MODULE + "await VelaSync.run(); await VelaSync.run(); return VelaSync.status.error")
            assert problem is None, problem
            file = each.shared / "out.json"
            if file.exists():
                out = json.loads(file.read_text())
                if not out["on"]:
                    self.copies.pop(out["device"]["id"], None)
                elif out["entries"] is not None and out["account"] == account:
                    self.copies[out["device"]["id"]] = {**out["device"], "at": out["at"], "entries": out["entries"], "tabs": out["tabs"], "history": out.get("history")}
            for other in self.devices:
                (other.shared / "in.json").write_text(json.dumps({"format": 1, "state": state, "account": account, "devices": list(self.copies.values()) if state == "ready" else []}))

    def settle(self) -> None:
        for _ in range(3):
            self.turn()


class Sync(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fake, cls.site = FakeApp().__enter__(), Site().__enter__()
        with ThreadPoolExecutor() as pool:
            cls.one, cls.two = pool.map(lambda _: Vela(APP), range(2))
        cls.account = Account(cls.one, cls.two)
        for each in (cls.one, cls.two):
            each.js("await bookmarks_ready(); async function bookmarks_ready() { for (const c of (await PlacesUtils.promiseBookmarksTree('toolbar_____')).children ?? []) await PlacesUtils.bookmarks.remove(c.guid); }")

    @classmethod
    def tearDownClass(cls):
        cls.one.close(), cls.two.close()
        cls.site.__exit__(), cls.fake.__exit__()

    def test_1_off_until_turned_on(self):
        self.one.js(MODULE + "await VelaSync.run(); await sleep(300)")
        self.assertFalse((self.one.shared / "out.json").exists())
        self.assertEqual(self.one.js(MODULE + "return [VelaSync.on, VelaSync.status.state]"), [False, "off"])

    def test_2_both_devices_end_up_with_both_and_nothing_twice(self):
        add = MODULE + """
          const f = await bookmarks.insert({ parentGuid: "toolbar_____", type: bookmarks.TYPE_FOLDER, title: "Cooking" });
          await bookmarks.insert({ parentGuid: f.guid, url: "https://example.org/soup", title: "Soup" });
          await bookmarks.insert({ parentGuid: f.guid, url: "https://example.org/" + args[0], title: args[0] });
          await bookmarks.insert({ parentGuid: "toolbar_____", url: "javascript:void(0)", title: "Script" });"""
        self.one.js(add, "bread")
        self.two.js(add, "salad")
        self.two.js("PlacesUtils.tagging.tagURI(Services.io.newURI('https://example.org/salad'), ['green'])")
        self.two.js("Services.prefs.setStringPref('vela.theme.colors', 'vela')")
        self.one.js("Services.prefs.setStringPref('browser.newtabpage.pinned', JSON.stringify([{ url: 'https://example.org/one', label: 'One' }]))")
        for each in (self.one, self.two):
            each.js("Services.prefs.setBoolPref('vela.sync.enabled', true)")
        # Nothing is sent before the account has answered.
        self.one.js(MODULE + "await VelaSync.run()")
        self.assertIsNone(json.loads((self.one.shared / "out.json").read_text())["entries"])
        self.account.settle()
        trees = [each.js(TREE) for each in (self.one, self.two)]
        for tree in trees:
            folders = [each for each in tree if isinstance(each, list)]
            self.assertEqual([name for name, _ in folders], ["Cooking"])
            self.assertEqual(sorted(folders[0][1]), ["Soup|https://example.org/soup", "bread|https://example.org/bread", "salad|https://example.org/salad"])
            self.assertEqual(len([each for each in tree if isinstance(each, str)]), 1)
        self.assertEqual(self.one.js("return PlacesUtils.tagging.getTagsForURI(Services.io.newURI('https://example.org/salad'))"), ["green"])
        self.assertEqual(self.one.js("return Services.prefs.getStringPref('vela.theme.colors')"), "vela")

    def test_3_a_change_and_a_removal_travel(self):
        self.one.js(MODULE + "await bookmarks.update({ guid: (await bookmarks.fetch({ url: 'https://example.org/soup' })).guid, title: 'Lentil soup' })")
        self.two.js(MODULE + "await bookmarks.remove((await bookmarks.fetch({ url: 'https://example.org/bread' })).guid)")
        self.account.settle()
        for each in (self.one, self.two):
            [[_, inside]] = [part for part in each.js(TREE) if isinstance(part, list)]
            self.assertEqual(sorted(inside), ["Lentil soup|https://example.org/soup", "salad|https://example.org/salad"])

    def test_3b_a_change_made_while_a_look_is_running_is_kept(self):
        # Just after the bookmarks were read, before the look ends: the moment a change used to be taken for an old copy.
        self.two.js(MODULE + "await bookmarks.update({ guid: (await bookmarks.fetch({ url: 'https://example.org/salad' })).guid, title: 'Green salad' })")
        self.account.turn()
        self.one.js(MODULE + """
          const read = PlacesUtils.promiseBookmarksTree; let done = false;
          const guid = (await bookmarks.fetch({ url: 'https://example.org/soup' })).guid;
          PlacesUtils.promiseBookmarksTree = async function (root, ...more) {
            const out = await read.call(this, root, ...more);
            if (root === 'mobile______' && !done) {
              done = true;
              await bookmarks.update({ guid, title: 'Pea soup' });
              await bookmarks.insert({ parentGuid: (await bookmarks.fetch(guid)).parentGuid, url: 'https://example.org/late', title: 'Late' });
              Services.prefs.setStringPref('vela.theme.colors', 'system');
            }
            return out;
          };
          try { await VelaSync.run(); } finally { PlacesUtils.promiseBookmarksTree = read; }
          if (!done) throw new Error('The look did not read the bookmarks');""")
        self.account.settle()
        for each in (self.one, self.two):
            [[_, inside]] = [part for part in each.js(TREE) if isinstance(part, list)]
            self.assertEqual(sorted(inside), ["Green salad|https://example.org/salad", "Late|https://example.org/late", "Pea soup|https://example.org/soup"])
            self.assertEqual(each.js("return Services.prefs.getStringPref('vela.theme.colors')"), "system")
        self.one.js("Services.prefs.setStringPref('vela.theme.colors', 'vela')")
        self.one.js(MODULE + "const { children } = await PlacesUtils.promiseBookmarksTree((await PlacesUtils.promiseBookmarksTree('toolbar_____')).children.find(c => c.title === 'Cooking').guid); await bookmarks.remove(children.find(c => c.title === 'Late').guid)")
        self.account.settle()
        # And nothing keeps sync going once both agree.
        before = (self.one.shared / "out.json").stat().st_mtime_ns
        self.account.settle()
        self.assertEqual((self.one.shared / "out.json").stat().st_mtime_ns, before)

    def test_4_an_added_bookmark_keeps_its_folder_when_the_folder_was_removed_elsewhere(self):
        self.two.js(MODULE + "await bookmarks.remove((await PlacesUtils.promiseBookmarksTree('toolbar_____')).children.find(c => c.title === 'Cooking').guid)")
        self.one.js(MODULE + "await bookmarks.insert({ parentGuid: (await PlacesUtils.promiseBookmarksTree('toolbar_____')).children.find(c => c.title === 'Cooking').guid, url: 'https://example.org/new', title: 'New' })")
        self.account.settle()
        for each in (self.one, self.two):
            [[name, inside]] = [part for part in each.js(TREE) if isinstance(part, list)]
            self.assertEqual([name, inside], ["Cooking", ["New|https://example.org/new"]])

    def test_5_shortcuts_and_workspaces(self):
        self.two.js("Services.prefs.setStringPref('browser.newtabpage.pinned', JSON.stringify([{ url: 'https://example.org/one', label: 'One' }, { url: 'https://example.org/two', label: 'Two' }]))")
        self.one.js("await gZenWorkspaces.createAndSaveWorkspace('Work', undefined, true); await sleep(300)")
        self.account.settle()
        self.assertEqual([s["label"] for s in json.loads(self.one.js("return Services.prefs.getStringPref('browser.newtabpage.pinned')")) if s], ["One", "Two"])
        names = [each.js("return gZenWorkspaces.getWorkspaces().map(s => s.name)") for each in (self.one, self.two)]
        self.assertEqual(names[0], names[1])
        self.assertEqual(names[0].count("Work"), 1)
        self.assertEqual(len(names[0]), 2)

    def test_6_open_tabs_without_private_ones(self):
        url = self.site.url
        self.one.js("""
          const none = { triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({}) };
          gBrowser.addTab(args[0] + "/two", none); gBrowser.addTrustedTab("about:config");
          const win = OpenBrowserWindow({ private: true }); await new Promise(r => win.addEventListener("load", r, { once: true }));
          for (let i = 0; i < 80 && !win.document.documentElement.hasAttribute("vela-ready"); i++) await sleep(100);
          win.gBrowser.addTab(args[0] + "/secret", none); await sleep(900); window.privateWindow = win;""", url)
        self.account.settle()
        text = (self.one.shared / "out.json").read_text()
        self.assertNotIn("secret", text)
        self.assertNotIn("about:config", text)
        devices = self.two.js(MODULE + "return VelaSync.status.devices")
        self.assertEqual([[tab["url"] for tab in window["tabs"]] for window in devices[0]["windows"]], [[url + "/two"]])
        opened = self.two.js(MODULE + "return VelaSync.openTabs(window, VelaSync.status.devices[0].windows.flatMap(w => w.tabs))")
        self.assertEqual(opened, 1)
        self.assertEqual(self.one.js(MODULE + "const n = VelaSync.openTabs(privateWindow, [{ url: args[0] }]); privateWindow.close(); return n", url), 0)

    def test_6b_a_sent_page_history_and_what_a_space_keeps(self):
        names = [each.js(MODULE + "return VelaSync.status.devices.map(d => d.id)")[0] for each in (self.one, self.two)]
        self.assertFalse(self.one.js(MODULE + "return VelaSync.kindOn('history')"))
        for each in (self.one, self.two):
            each.js("Services.prefs.setBoolPref('vela.sync.history', true)")
        self.one.js("await PlacesUtils.history.insert({ url: 'https://example.org/read', title: 'Read', visits: [{ date: new Date(Date.now() - 60000) }] })")
        self.one.js(MODULE + "await VelaSync.send(args[0], { url: 'https://example.org/sent', title: 'Sent' })", names[0])
        self.one.js("const { VelaSpaces } = ChromeUtils.importESModule('chrome://browser/content/vela/VelaSpaces.sys.mjs'); await VelaSpaces.set(gZenWorkspaces.getWorkspaces()[0].uuid, 'note', 'Remember this')")
        self.account.settle()
        self.assertEqual(self.two.js(MODULE + "return VelaSync.status.inbox.map(each => each.url)"), ["https://example.org/sent"])
        self.assertTrue(self.two.js("return !!(await PlacesUtils.history.fetch('https://example.org/read'))"))
        self.assertEqual(self.two.js("const { VelaSpaces } = ChromeUtils.importESModule('chrome://browser/content/vela/VelaSpaces.sys.mjs'); return gZenWorkspaces.getWorkspaces().map(s => VelaSpaces.of(s.uuid).note).filter(Boolean)"), ["Remember this"])
        self.one.js("await PlacesUtils.history.remove('https://example.org/read')")
        self.one.js(MODULE + "await VelaSync.now()")
        self.account.settle()
        self.assertFalse(self.two.js("return !!(await PlacesUtils.history.fetch('https://example.org/read'))"))

    def test_7_a_bad_entry_changes_nothing(self):
        before = self.two.js(TREE)
        now = int(time.time() * 1000) + 5000
        bad = {
            "b:AAAAAAAAAAAA": {"t": now, "v": {"k": "b", "p": "toolbar_____", "n": "x", "u": "javascript:alert(1)"}},
            "b:toolbar_____": {"t": now, "d": 1}, "p:browser.startup.homepage": {"t": now, "v": "https://example.org"},
            "p:vela.theme.colors": {"t": now, "v": "url(x)"}, "p:vela.sync.enabled": {"t": now, "v": False}, "w:nonsense": {"t": now, "v": {"n": "Bad"}}, "z:1": {"t": now, "v": 1},
        }
        self.account.copies["ffffffff-0000-4000-8000-000000000000"] = {"id": "ffffffff-0000-4000-8000-000000000000", "name": "Bad", "at": now, "entries": bad, "tabs": {"windows": [{"tabs": [{"url": "file:///etc/passwd", "title": "x"}]}]}}
        self.account.turn()
        self.account.turn()
        self.assertEqual(self.two.js(TREE), before)
        self.assertEqual(self.two.js("return [Services.prefs.getStringPref('browser.startup.homepage'), Services.prefs.getBoolPref('vela.sync.enabled'), Services.prefs.getStringPref('vela.theme.colors')]"), ["about:newtab", True, "vela"])
        self.assertNotIn("Bad", self.two.js("return gZenWorkspaces.getWorkspaces().map(s => s.name)"))
        # It stays in the account for the next test: one device's bad copy does not hold up the others.

    def test_8_a_great_loss_here_is_not_passed_on(self):
        self.one.js(MODULE + "await bookmarks.insertTree({ guid: 'toolbar_____', children: Array.from({ length: 60 }, (_, i) => ({ url: 'https://example.org/many/' + i, title: 'Many ' + i })) })")
        self.account.settle()
        self.assertEqual(len(self.two.js(TREE)), 62)
        self.two.js(MODULE + "await bookmarks.eraseEverything()")
        self.account.settle()
        self.assertEqual(len(self.one.js(TREE)), 62)
        self.assertEqual(self.two.js(MODULE + "return VelaSync.status.held"), ["bookmarks"])

    def test_9_another_account_and_turning_off(self):
        before = self.one.js(TREE)
        self.account.turn(account="b" * 32)
        self.one.js(MODULE + "await VelaSync.run()")
        self.assertEqual(self.one.js(MODULE + "return VelaSync.status.state"), "other-account")
        self.assertIsNone(json.loads((self.one.shared / "out.json").read_text())["entries"])
        self.one.js("Services.prefs.setBoolPref('vela.sync.enabled', false); await sleep(600)")
        self.assertFalse(json.loads((self.one.shared / "out.json").read_text())["on"])
        self.assertEqual(self.one.js(TREE), before)

    def test_zz_nothing_of_vela_failed(self):
        self.assertEqual(self.one.errors() + self.two.errors(), [])


if __name__ == "__main__":
    unittest.main(verbosity=1)
