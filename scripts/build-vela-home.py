#!/usr/bin/env python3
"""Writes Vela's new tab stylesheet with the logo and the serif inside it as data.

Usage: build-vela-home.py OUTPUT.css
The new tab page loads nothing from outside its own stylesheet, so the logo (vela.svg) and the wordmark
(vela-wordmark.svg, drawn from EB Garamond by make-vela-wordmark.py) go in as data: URLs.
"""
import base64
import re
import sys
from pathlib import Path

here = Path(__file__).resolve().parent
css = (here / "vela-home.css").read_text(encoding="utf-8")
# The design system, for a page that has no attribute of its own: the setting itself says which colors are in use.
tokens = (here / "vela/tokens.css").read_text(encoding="utf-8")
system = re.compile(r':root\[vela-colors="system"\] (\{[^}]*\})')
if len(system.findall(tokens)) != 1:
    raise SystemExit("tokens.css should set the system colors in one place")
tokens = system.sub(r'@media -moz-pref("vela.theme.colors", "system") { :root \1 }', tokens).replace(":root[vela-colors]", ":root")
css = css.replace("/* @tokens */", tokens)
logo = base64.b64encode((here / "vela.svg").read_bytes()).decode("ascii")
wordmark = base64.b64encode((here / "vela-wordmark.svg").read_bytes()).decode("ascii")
def data(svg):
    return "data:image/svg+xml;base64," + base64.b64encode(svg.encode("utf-8")).decode("ascii")


# vela.svg's three shapes in order (back stroke, sail, flame), each alone as a black mask the page fills with color.
source = (here / "vela.svg").read_text(encoding="utf-8")
view = re.search(r'viewBox="([^"]+)"', source).group(1)
shapes = re.findall(r'<path[^>]*\sd="([^"]+)"', source)
if len(shapes) != 3:
    raise SystemExit("vela.svg should hold three paths: back stroke, sail, flame")
for name, d in zip(("BACK", "SAIL", "FLAME"), shapes):
    css = css.replace(f"@VELA_MARK_{name}@", data(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{view}"><path d="{d}"/></svg>'))
css = css.replace("@VELA_LOGO@", "data:image/svg+xml;base64," + logo)
css = css.replace("@VELA_WORDMARK@", "data:image/svg+xml;base64," + wordmark)
for name in ("by", "os"):
    css = css.replace(f"@VELA_BYLINE_{name.upper()}@", data((here / f"vela-byline-{name}.svg").read_text(encoding="utf-8")))
if "@VELA_" in css:
    raise SystemExit("vela-home.css has a placeholder build-vela-home.py does not know")
Path(sys.argv[1]).write_text(css, encoding="utf-8")
