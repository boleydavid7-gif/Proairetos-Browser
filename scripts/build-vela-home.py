#!/usr/bin/env python3
"""Writes Vela's new tab stylesheet with the logo and the serif inside it as data.

Usage: build-vela-home.py OUTPUT.css
The new tab page loads nothing from outside its own stylesheet, so the logo (vela-page.svg) and the wordmark
(vela-wordmark.svg, drawn from EB Garamond by make-vela-wordmark.py) go in as data: URLs.
"""
import base64
import sys
from pathlib import Path

from vela_tokens import page_tokens

here = Path(__file__).resolve().parent
css = (here / "vela-home.css").read_text(encoding="utf-8")
css = css.replace("/* @tokens */", page_tokens())
logo = base64.b64encode((here / "vela-page.svg").read_bytes()).decode("ascii")
wordmark = base64.b64encode((here / "vela-wordmark.svg").read_bytes()).decode("ascii")
def data(svg):
    return "data:image/svg+xml;base64," + base64.b64encode(svg.encode("utf-8")).decode("ascii")


css = css.replace("@VELA_LOGO@", "data:image/svg+xml;base64," + logo)
css = css.replace("@VELA_WORDMARK@", "data:image/svg+xml;base64," + wordmark)
for name in ("by", "os"):
    css = css.replace(f"@VELA_BYLINE_{name.upper()}@", data((here / f"vela-byline-{name}.svg").read_text(encoding="utf-8")))
if "@VELA_" in css:
    raise SystemExit("vela-home.css has a placeholder build-vela-home.py does not know")
Path(sys.argv[1]).write_text(css, encoding="utf-8")
