#!/usr/bin/env python3
"""Puts Vela into an official Zen release, the way apply-vela-native.sh puts it into a build.

Used by vela-preview.sh (a quick look) and package-vela-deb.sh (the .deb ProairetOS installs). Each step works on an
unpacked app archive (omni.ja) or on the release folder:

  vela-overlay.py window  <omni dir> <vela-home.css>   Vela's window code, look, icons, font and new tab page
  vela-overlay.py brand   <omni dir>                    English strings and brand names read Vela (keys untouched)
  vela-overlay.py prefs   <out file> [user|default]     Vela's settings as user.js or a defaults file
  vela-overlay.py icons   <release dir>                 The window icons drawn from vela.svg (needs rsvg-convert)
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
    "browser.newtabpage.activity-stream.nova.enabled",
    # Zen's online services: sharing and the mods store point at names that never resolve (see README).
    "zen.share.enabled", "zen.share.base-url", "zen.injections.match-urls",
    "zen.welcome-screen.always-show", "browser.startup.homepage", "browser.startup.page",
}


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
    shutil.copyfile(ROOT / "scripts/vela.svg", content / "vela-logo.svg")
    shutil.copyfile(ROOT / "scripts/vela-logo-tint.svg", content / "vela-logo-tint.svg")
    shutil.copyfile(ROOT / "scripts/vela-native.js", content / "vela-native.js")
    (content / "vela-styles.css").write_bytes(
        (ROOT / "scripts/vela-chrome.css").read_bytes() + b"\n" + (ROOT / "scripts/vela-curated-mods.css").read_bytes())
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
        updated = module.convert_locale(original)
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


def icons(release: Path) -> None:
    if not shutil.which("rsvg-convert"):
        raise SystemExit("rsvg-convert is needed for the icons (librsvg2-bin).")
    folder = release / "browser/chrome/icons/default"
    for file in folder.glob("default*.png"):
        size = re.search(r"(\d+)", file.name).group(1)
        subprocess.run(["rsvg-convert", "-w", size, "-h", size, str(ROOT / "scripts/vela.svg"), "-o", str(file)], check=True)


if __name__ == "__main__":
    command, *args = sys.argv[1:] or ["help"]
    if command == "window":
        window(Path(args[0]), Path(args[1]))
    elif command == "newtab":
        newtab(Path(args[0]), Path(args[1]))
    elif command == "brand":
        brand(Path(args[0]))
    elif command == "prefs":
        prefs(Path(args[0]), args[1] if len(args) > 1 else "user")
    elif command == "icons":
        icons(Path(args[0]))
    else:
        print(__doc__)
        sys.exit(2)
