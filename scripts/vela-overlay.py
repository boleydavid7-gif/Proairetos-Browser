#!/usr/bin/env python3
"""Puts Vela into an official Zen release, the way apply-vela-native.sh puts it into a build.

Used by vela-preview.sh (a quick look) and package-vela-deb.sh (the .deb ProairetOS installs). Each step works on an
unpacked app archive (omni.ja) or on the release folder:

  vela-overlay.py window  <omni dir> <vela-home.css>   Vela's window code, look, icons, font and new tab page
  vela-overlay.py places  <sidebar.css>                 Firefox's Bookmarks and History panels (window does it too)
  vela-overlay.py dialogs <zen-theme.css>               every dialog's buttons (window does it too)
  vela-overlay.py pages   <out.css>                     the browser's own pages and dialogs (window does it too)
  vela-overlay.py sites   <omni dir>                    A window of its own for an installed website (the toolkit's archive)
  vela-overlay.py brand   <omni dir>                    English strings and brand names read Vela (keys untouched)
  vela-overlay.py prefs   <out file> [user|default]     Vela's settings as user.js or a defaults file
  vela-overlay.py icons   <release dir>                 The window icons drawn from vela.svg (needs rsvg-convert)
  vela-overlay.py debrand <omni dir>                    Zen's and Firefox's logos, fox pictures and links taken out
  vela-overlay.py scripts <original> <release dir>      Fails when a script Vela changed no longer parses (needs node)
  vela-overlay.py check   <release dir>                 Fails when a Zen or Firefox name, logo or link is left
"""
from __future__ import annotations

import importlib.util
import json
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# Zen settings Vela's layout depends on, besides every vela.* setting and prefs/zen/vela.yaml.
LAYOUT = {
    "zen.urlbar.replace-newtab", "zen.view.use-single-toolbar", "zen.view.sidebar-expanded",
    "zen.view.show-newtab-button-top", "zen.urlbar.behavior", "zen.welcome-screen.seen",
    "browser.newtabpage.activity-stream.feeds.topsites",
    "browser.newtabpage.activity-stream.nova.enabled", "browser.newtabpage.activity-stream.newtabWallpapers.enabled",
    # Zen's online services: sharing and the mods store point at names that never resolve (see README).
    "zen.share.enabled", "zen.share.base-url", "zen.injections.match-urls",
    "zen.welcome-screen.always-show", "browser.startup.homepage", "browser.startup.page",
}


# The window's stylesheet: the design system first, Firefox's own tokens on it, then the window, then what opens over it.
STYLES = ("vela/tokens.css", "vela-roles.css", "vela-chrome.css", "vela-surfaces.css")


def between(sheet: Path, name: str, last: str, first: str = "") -> None:
    """Puts rules at a stylesheet's end (and an import at its start) between marker comments, replaced on every run."""
    if not sheet.is_file():
        raise SystemExit(f"{sheet.name} was not found in this release.")
    begin, end = f"/* {name} begin */", f"/* {name} end */"
    text = re.sub(re.escape(begin) + r".*?" + re.escape(end) + r"\n?", "", sheet.read_text(), flags=re.S)
    head = f"{begin}\n{first}\n{end}\n" if first else ""
    sheet.write_text(f"{head}{text.rstrip()}\n{begin}\n{last}{end}\n")


def places(sheet: Path) -> None:
    """Firefox's Bookmarks and History panels: the design system imported first, Vela's rules after Firefox's own."""
    between(sheet, "vela-places", (ROOT / "scripts/vela-places.css").read_text(), '@import url("chrome://browser/content/vela/tokens.css");')


def dialogs(sheet: Path) -> None:
    """The buttons of every dialog, in Zen's own stylesheet for them."""
    between(sheet, "vela-dialogs", (ROOT / "scripts/vela-dialogs.css").read_text())


def pages(out: Path) -> None:
    """The stylesheet of the browser's own pages and dialogs (chrome://browser/content/vela/pages.css)."""
    sys.path.insert(0, str(ROOT / "scripts"))
    from vela_tokens import pages_sheet
    out.write_text(pages_sheet(), encoding="utf-8")


def window(omni: Path, home: Path) -> None:
    content = omni / "chrome/browser/content/browser"
    xhtml = content / "browser.xhtml"
    if not xhtml.is_file():
        raise SystemExit("Could not read the release's app archive (browser.xhtml is missing).")
    (content / "vela-icons").mkdir(exist_ok=True)
    for icon in (ROOT / "scripts/vela-icons").glob("*.svg"):
        shutil.copyfile(icon, content / "vela-icons" / icon.name)
    (content / "fonts").mkdir(exist_ok=True)
    shutil.copyfile(ROOT / "scripts/fonts/eb-garamond-500.woff2", content / "fonts/eb-garamond-500.woff2")
    shutil.copyfile(ROOT / "scripts/vela-small.svg", content / "vela-logo.svg")
    shutil.copyfile(ROOT / "scripts/vela-native.js", content / "vela-native.js")
    shutil.rmtree(content / "vela-apps", ignore_errors=True)
    # Vela's modules, its pages and the design system's sheet (chrome://browser/content/vela/).
    shutil.rmtree(content / "vela", ignore_errors=True)
    shutil.copytree(ROOT / "scripts/vela", content / "vela")
    pages(content / "vela/pages.css")
    (content / "vela-styles.css").write_bytes(b"\n".join((ROOT / "scripts" / name).read_bytes() for name in STYLES))
    preferences(content / "preferences/preferences.xhtml")
    use_browser_settings(omni)
    places(omni / "chrome/browser/skin/classic/browser/places/sidebar.css")
    dialogs(content / "zen-styles/zen-theme.css")
    s = xhtml.read_text()
    if "vela-native.js" not in s:
        anchors = list(re.finditer(
            r'<script\b[^>]*src="chrome://browser/content/browser-main\.js"[^>]*(?:/>|>\s*</script>)', s))
        if len(anchors) != 1:
            raise SystemExit("Browser script anchor not found in this Zen release.")
        s = s[:anchors[0].end()] + (
            '\n  <link rel="stylesheet" href="chrome://browser/content/vela-styles.css" />'
            '\n  <script src="chrome://browser/content/vela-native.js"></script>') + s[anchors[0].end():]
        xhtml.write_text(s)
    css = home.read_text()
    sheets = list((omni / "chrome/browser/builtin-addons/newtab").rglob("activity-stream.css"))
    if not sheets:
        raise SystemExit("The new tab page's stylesheet was not found in this Zen release.")
    for sheet in sheets:
        text = sheet.read_text()
        if "/* vela-home */" not in text:
            sheet.write_text(text + "\n/* vela-home */\n" + css)


def sites(omni: Path) -> None:
    """Installed websites in windows of their own: `vela --vela-site …`, taken by Firefox's handler for such windows."""
    handler = omni / "moz-src/browser/components/taskbartabs/TaskbarTabsCmd.sys.mjs"
    s = handler.read_text() if handler.is_file() else ""
    if "VelaSites" in s:
        return
    anchor = "  handle(aCmdLine) {\n"
    if s.count(anchor) != 1:
        raise SystemExit("The command line of a website's own window was not found in this Zen release.")
    handler.write_text(s.replace(anchor, anchor + """    if (
      ChromeUtils.importESModule(
        "chrome://browser/content/vela/VelaSites.sys.mjs"
      ).VelaSites.handle(aCmdLine)
    ) {
      return;
    }
"""))


def _inject_home_css(text: str, css: str) -> str:
    begin, end = "/* vela-home begin */", "/* vela-home end */"
    text = re.sub(re.escape("\n" + begin) + r".*?" + re.escape(end) + r"\n?", "", text, flags=re.S)
    return text.rstrip("\n") + "\n\n" + begin + "\n" + css + end + "\n"


def newtab(release: Path, home: Path) -> None:
    """Patch the packaged Activity Stream stylesheet in the browser archives."""
    css = home.read_text()
    patched: list[str] = []
    archives = sorted([*release.rglob("*.xpi"), *release.rglob("*.ja")])

    # The new-tab extension may be stored as an XPI or inside either omni.ja archive.
    for archive in archives:
        if archive.suffix == ".xpi" and not any(token in archive.name.lower() for token in ("activity-stream", "newtab")):
            continue
        temporary = archive.with_name(archive.name + ".vela-tmp")
        try:
            try:
                source_context = zipfile.ZipFile(archive, "r")
            except zipfile.BadZipFile:
                print(f"Skipping non-ZIP browser archive: {archive.relative_to(release)}")
                continue
            with source_context as source:
                css_names = [name for name in source.namelist() if name.endswith("activity-stream.css")]
                if not css_names:
                    continue
                with zipfile.ZipFile(temporary, "w") as output:
                    output.comment = source.comment
                    for info in source.infolist():
                        data = source.read(info.filename)
                        if info.filename in css_names:
                            data = _inject_home_css(data.decode("utf-8"), css).encode("utf-8")
                            patched.append(f"{archive.relative_to(release)}!/{info.filename}")
                        output.writestr(info, data)
            temporary.replace(archive)
        finally:
            temporary.unlink(missing_ok=True)

    # Some development builds ship the stylesheet unpacked instead of in an archive.
    for sheet in sorted(release.rglob("activity-stream.css")):
        if not sheet.is_file():
            continue
        text = sheet.read_text()
        if "/* vela-home begin */" not in text:
            sheet.write_text(_inject_home_css(text, css))
            patched.append(str(sheet.relative_to(release)))

    if not patched:
        raise SystemExit("No packaged Activity Stream stylesheet found in the browser archives.")
    print("Vela new-tab CSS patched: " + ", ".join(patched))


def _branding_module():
    spec = importlib.util.spec_from_file_location("brand_vela_ui", ROOT / "scripts/brand-vela-ui.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def brand(omni: Path) -> None:
    """The same string rewriting as brand-vela-ui.py, on a release's English files instead of the source tree."""
    module = _branding_module()
    changed = 0
    files = [p for p in omni.rglob("*") if p.is_file() and p.suffix in (".ftl", ".properties") and "en-US" in p.parts]
    for path in files:
        original = path.read_bytes().decode("utf-8")
        updated = module.convert_firefox(module.convert_locale(original))
        if path.name == "brand.ftl":
            for key in module.BRAND_KEYS:
                updated = re.sub(r"(?m)^(-" + re.escape(key) + r"[ \t]*=)[^\r\n]*", r"\1 Vela", updated)
        if path.name == "brand.properties":
            updated = re.sub(r"(?m)^((?:brandShorterName|brandShortName|brandFullName)[ \t]*=)[^\r\n]*", r"\1Vela", updated)
        if module.is_merged(updated):
            raise SystemExit(f"{path}: malformed localization after branding")
        if updated != original:
            path.write_bytes(updated.encode("utf-8"))
            changed += 1
    print(f"Vela branding: {changed} of {len(files)} English files changed.")


# A release is an official Linux build: what a setting's condition asks of the build, as the build would answer.
BUILD = {"MOZILLA_OFFICIAL": True, "XP_LINUX": True, "XP_UNIX": True, "XP_WIN": False, "XP_MACOSX": False}


def applies(condition: str) -> bool:
    if not condition:
        return True
    match = re.fullmatch(r"(!?)defined\((\w+)\)", condition.strip())
    if not match:
        return False
    return BUILD.get(match.group(2), False) != bool(match.group(1))


def settings() -> list[tuple[str, str]]:
    found: list[tuple[str, str]] = [("browser.shell.checkDefaultBrowser", "false")]
    for path in sorted((ROOT / "prefs").rglob("*.yaml")):
        for entry in re.split(r"\n(?=- name: )", path.read_text()):
            head = re.match(r"(?:.*\n)*?- name: (\S+)\n((?:  .*\n?)*)", entry)
            if not head:
                continue
            name, body = head.group(1), head.group(2)
            value_line = re.search(r"(?m)^  value: (.*)$", body)
            condition = re.search(r'(?m)^  condition: "([^"]*)"', body)
            if not value_line or not applies(condition.group(1) if condition else ""):
                continue
            value = value_line.group(1)
            if not (name.startswith("vela.") or name in LAYOUT or path.name == "vela.yaml"):
                continue
            value = value.strip()
            if value[:1] == "'" and value[-1:] == "'":
                value = json.dumps(value[1:-1])
            elif not (value in ("true", "false") or re.fullmatch(r"-?\d+", value) or value[:1] == '"'):
                value = json.dumps(value)
            found.append((name, value))
    return found


def prefs(out: Path, kind: str) -> None:
    call = "user_pref" if kind == "user" else "pref"
    lines = ["// Vela's settings (prefs/ in Proairetos-Browser), written by scripts/vela-overlay.py."]
    lines += [f'{call}("{name}", {value});' for name, value in settings()]
    out.write_text("\n".join(lines) + "\n")


def preferences(path: Path) -> None:
    text = path.read_text()
    if "vela/vela-page.js" in text:
        return
    if text.count("</head>") != 1:
        raise SystemExit("The Settings page head was not found.")
    path.write_text(text.replace("</head>", """  <link rel="stylesheet" href="chrome://browser/content/vela/preferences.css"/>
  <script type="module" src="chrome://browser/content/vela/vela-page.js"></script>
</head>"""))


def use_browser_settings(omni: Path) -> None:
    """Use the same Settings page in previews and packaged releases."""
    preferences = omni / "chrome/browser/content/browser/preferences/preferences.xhtml"
    if preferences.is_file() and 'id="category-zen-settings"' in preferences.read_text():
        text = preferences.read_text()
        text = re.sub(r'\s*<html:a id="zenThemeMarketplaceLink"[^>]*/>', "", text)
        preferences.write_text(settings_that_work(text))
        script = preferences.with_name("zen-settings.js")
        text, start = script.read_text(), "  zenSettingsButton.addEventListener("
        if text.count(start) != 1:
            raise SystemExit("The settings page's way to Zen's window was not found in this Zen release.")
        script.write_text(text.replace(start, "  zenSettingsButton?.addEventListener("))
    # Every way to the settings leads to the settings page, never to Zen's window.
    service = omni / "modules/zen/settings/ZenSettings.sys.mjs"
    if service.is_file() and "Vela's settings are pages" not in service.read_text():
        text, start = service.read_text(), "handleOpenPreferences(paneID, extraArgs) {"
        if text.count(start) != 1:
            raise SystemExit("Zen's settings window was not found in this Zen release.")
        service.write_text(text.replace(start, start + "\n    if (true) return false; // Vela's settings are pages"))


def settings_that_work(text: str) -> str:
    """The settings page without the way to Zen's own settings window (what that window
    changes is Zen's sidebar and its integrations) and without the line about a mod store Vela has none of."""
    gone = (r'<html:moz-page-nav-button id="category-zen-settings"[\s\S]*?</html:moz-page-nav-button>',
            r'<description[^>]*data-l10n-id="zen-theme-marketplace-description"[^>]*?(?:/>|>\s*</description>)')
    for part in gone:
        text, found = re.subn(part, "", text)
        if found != 1:
            raise SystemExit(f"A setting to leave out was not found once in this Zen release ({found}): {part}")
    return text


def icons(release: Path) -> None:
    if not shutil.which("rsvg-convert"):
        raise SystemExit("rsvg-convert is needed for the icons (librsvg2-bin).")
    folder = release / "browser/chrome/icons/default"
    for file in folder.glob("default*.png"):
        size = re.search(r"(\d+)", file.name).group(1)
        subprocess.run(["rsvg-convert", "-w", size, "-h", size, str(ROOT / "scripts/vela.svg"), "-o", str(file)], check=True)


# Pictures that show Firefox's logo, Mozilla's fox (Kit) or Zen's logo, by file name. Each is replaced with Vela's
# mark at the same size. Checked by eye against Zen 1.24.3b: every fox and Firefox or Zen logo in both archives.
LOGO_PICTURE = re.compile(
    r"(fox|mascot|(^|[-_/])kit-|pbm-logo|wordmark|splash-logo|about-logo|^about\.png$|^icon\d+\.png$|"
    r"^document\.ico$|no-connection|security-error|fenix|^lockwise\\.svg$|^monitor\.svg$|^send\.svg$|"
    r"mr-rtamo|person-typing|desktop-to-mobile|windows-guidance|aurora|nightly|^line\.svg$|share-firefox)",
    re.IGNORECASE)
PICTURE = (".svg", ".png", ".webp", ".ico", ".jpg", ".jpeg", ".gif", ".avif")
# Zen's own links: its website, documentation, donations, issues and community. Vela has none of these.
ZEN_SITE = re.compile(r"https?://(?:[\w-]+\.)*zen-browser\.app[^\"'\s)<>]*|https://github\.com/zen-browser/[^\"'\s)<>]*")


def is_logo_picture(path: Path) -> bool:
    if path.suffix.lower() not in PICTURE:
        return False
    if path.name == "tab-groups.svg":
        return "illustrations" in path.parts
    return bool(LOGO_PICTURE.search(path.name)) or "branding" in path.parts


def _png_size(data: bytes) -> tuple[int, int] | None:
    if data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) > 24:
        return int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")
    return None


def _vela_picture(path: Path) -> None:
    mark = ROOT / ("scripts/vela-wordmark.svg" if "wordmark" in path.name else "scripts/vela.svg")
    if path.suffix.lower() == ".svg":
        shutil.copyfile(mark if "wordmark" in path.name else ROOT / "scripts/vela-page.svg", path)
        return
    width, height = _png_size(path.read_bytes()) or (256, 256)
    side = max(16, min(width, height))
    # Gecko reads a picture by its contents, so a PNG under the old name (.ico, .webp) shows as before.
    subprocess.run(["rsvg-convert", "-w", str(side), "-h", str(side), str(mark), "-o", str(path)], check=True)


def debrand(omni: Path) -> None:
    if not shutil.which("rsvg-convert"):
        raise SystemExit("rsvg-convert is needed for the pictures (librsvg2-bin).")
    pictures = [p for p in omni.rglob("*") if p.is_file() and is_logo_picture(p)]
    for path in pictures:
        _vela_picture(path)
    # Zen's defaults that open its website (the first-run welcome and privacy tabs, what's new, release notes).
    for defaults in omni.glob("defaults/preferences/*.js"):
        text = defaults.read_text()
        # Pages to open are emptied. Zen's own settings (the mods store, sharing) keep their shape on a name that
        # never resolves: an empty pattern in the locked zen.injections.match-urls stops the browser at start.
        updated = re.sub(r'(pref\("(?!zen\.)[^"]+",\s*)"[^"]*zen-browser\.app[^"]*"', r'\1""', text)
        updated = re.sub(r'https?://(?:[\w-]+\.)*zen-browser\.app', "https://vela.invalid", updated)
        if updated != text:
            defaults.write_text(updated)
    about = omni / "chrome/browser/content/browser/zen-components/windows/zen-about.xhtml"
    if about.is_file():
        text = about.read_text()
        text = re.sub(r'\s*<html:p id="zen-about-community"[\s\S]*?</html:p>', "", text)
        text = re.sub(r'\s*<html:a id="zen-about-(?:release-notes|donate|issues)"[^>]*/>', "", text)
        text = re.sub(r'\s*<html:a href="https://www\.zen-browser\.app/privacy-policy/"[^>]*/>', "", text)
        about.write_text(text)
    library = omni / "moz-src/zen/library/ZenLibrary.mjs"
    if library.is_file():
        text = library.read_text()
        # To the brace at the entry's own indent: its command ends with one too.
        updated = re.sub(r'\n([ \t]*)\{\s*image: "chrome://browser/skin/zen-icons/heart-circle-fill\.svg",\s*'
                         r'l10nId: "library-footer-donate-button",[\s\S]*?\n\1\},', "", text)
        if updated == text:
            raise SystemExit("The Library's donate button was not found in this Zen release.")
        library.write_text(updated)
    for code in list(omni.rglob("*.mjs")) + list(omni.rglob("*.js")) + list(omni.rglob("*.xhtml")):
        text = code.read_text(errors="ignore")
        if "zen-browser.app" not in text and "github.com/zen-browser" not in text:
            continue
        if code.parent.name == "preferences" and code.parent.parent.name == "defaults":
            continue
        # An example address in a field reads example.com; a link left in code goes to Vela's settings instead.
        text = text.replace('"zen-browser\\\\.app"', '"example\\\\.com"').replace('"zen-browser.app"', '"example.com"')
        # Only quoted addresses: Zen's comments cite its issue tracker, which nobody sees.
        code.write_text(re.sub(r"([\"'`])(" + ZEN_SITE.pattern + r")\1", r"\1about:preferences\1", text))
    print(f"Vela debranding: {len(pictures)} pictures replaced.")


def scripts(original: Path, release: Path) -> None:
    """Fails when a script that differs from the release it came from no longer parses."""
    import tempfile, zipfile
    broken: list[str] = []
    count = 0
    for name in ("omni.ja", "browser/omni.ja"):
        with tempfile.TemporaryDirectory() as folder:
            before, after = Path(folder, "before"), Path(folder, "after")
            for archive, place in ((original / name, before), (release / name, after)):
                try:
                    zipfile.ZipFile(archive).extractall(place)
                except zipfile.BadZipFile:
                    subprocess.run(["unzip", "-qo", str(archive), "-d", str(place)], check=False, stderr=subprocess.DEVNULL)
            for file in [*after.rglob("*.mjs"), *after.rglob("*.js")]:
                known = before / file.relative_to(after)
                if known.is_file() and known.read_bytes() == file.read_bytes():
                    continue
                count += 1
                # A .js file is a module or a plain script, whichever it is loaded as.
                for kind in ("mjs",) if file.suffix == ".mjs" else ("cjs", "mjs"):
                    each = Path(folder, "each." + kind)
                    each.write_bytes(file.read_bytes())
                    done = subprocess.run(["node", "--check", str(each)], capture_output=True, text=True)
                    if not done.returncode:
                        break
                else:
                    reason = next((line for line in done.stderr.splitlines() if "Error" in line), "does not parse")
                    broken.append(f"{file.relative_to(after)}: {reason}")
    if broken:
        raise SystemExit("Scripts broken by packaging:\n  " + "\n  ".join(broken))
    if not count:
        raise SystemExit("No changed script was found, so nothing was checked.")
    print(f"Vela check: {count} changed scripts parse.")


def check(release: Path) -> None:
    """Fails when a Zen or Firefox name, picture or link is left anywhere a person can see it."""
    import tempfile, zipfile
    module = _branding_module()
    word = re.compile(r"(?<![\w./@-])(Firefox|Zen)(?![\w./@-])")
    vela = {(ROOT / "scripts/vela-page.svg").read_bytes(), (ROOT / "scripts/vela-wordmark.svg").read_bytes()}
    problems: list[str] = []
    for archive in (release / "browser/omni.ja", release / "omni.ja"):
        with tempfile.TemporaryDirectory() as folder:
            try:
                zipfile.ZipFile(archive).extractall(folder)
            except zipfile.BadZipFile:
                subprocess.run(["unzip", "-qo", str(archive), "-d", folder], check=False)
            root = Path(folder)
            for path in root.rglob("*"):
                if not path.is_file():
                    continue
                name = path.relative_to(root).as_posix()
                if path.suffix in (".ftl", ".properties") and "en-US" in path.parts:
                    for line in path.read_text(errors="ignore").splitlines():
                        body = line.strip()
                        if not body or body.startswith("#"):
                            continue
                        value = body.split("=", 1)[1] if module.ASSIGN.match(body) else (body if line[:1] in " \t" else "")
                        value = re.sub(r"https?://\S+", "", module.PLACEABLE.sub("", value))
                        if word.search(value):
                            problems.append(f"{name}: {body[:100]}")
                elif is_logo_picture(path):
                    data = path.read_bytes()
                    if path.suffix == ".svg" and data not in vela:
                        problems.append(f"{name}: a Zen or Firefox picture")
                elif path.suffix in (".mjs", ".js", ".xhtml", ".html", ".json"):
                    text = path.read_text(errors="ignore")
                    if "zen-browser.app" in text and not (path.parent.name == "preferences" and "pref(" in text
                                                         and not re.search(r'pref\("[^"]+",\s*"[^"]*zen-browser', text)):
                        problems.append(f"{name}: a link to Zen's website")
    for name in sorted(problems)[:60]:
        print("  " + name)
    if problems:
        raise SystemExit(f"Vela check: {len(problems)} Zen or Firefox names, pictures or links are left.")
    print("Vela check: no Zen or Firefox names, pictures or links left.")


if __name__ == "__main__":
    command, *args = sys.argv[1:] or ["help"]
    if command == "preferences":
        preferences(Path(args[0]))
    elif command == "window":
        window(Path(args[0]), Path(args[1]))
    elif command == "sites":
        sites(Path(args[0]))
    elif command == "dialogs":
        dialogs(Path(args[0]))
    elif command == "pages":
        pages(Path(args[0]))
    elif command == "places":
        places(Path(args[0]))
    elif command == "newtab":
        newtab(Path(args[0]), Path(args[1]))
    elif command == "brand":
        brand(Path(args[0]))
    elif command == "prefs":
        prefs(Path(args[0]), args[1] if len(args) > 1 else "user")
    elif command == "icons":
        icons(Path(args[0]))
    elif command == "debrand":
        debrand(Path(args[0]))
    elif command == "scripts":
        scripts(Path(args[0]), Path(args[1]))
    elif command == "check":
        check(Path(args[0]))
    else:
        print(__doc__)
        sys.exit(2)
