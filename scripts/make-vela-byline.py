#!/usr/bin/env python3
"""Draws the byline "by ProairetOS" as SVG shapes from Google Sans Flex at weight 500 (scripts/fonts, SIL Open Font
License), kerned by HarfBuzz, in two files with one viewBox: vela-byline-by.svg ("by Proairet") and
vela-byline-os.svg ("OS"). The new tab page lays both masks over the same box, the first in the muted ink and the
second in the accent, so "OS" always meets "Proairet" exactly, whatever the fonts on the computer.
Usage: make-vela-byline.py   (needs fonttools and uharfbuzz)
"""
import io
from pathlib import Path
import uharfbuzz as hb
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.transformPen import TransformPen

here = Path(__file__).resolve().parent
font = instantiateVariableFont(TTFont(here / "fonts" / "google-sans-flex-latin.ttf"), {"wght": 500})
buf = io.BytesIO(); font.save(buf)
hbfont = hb.Font(hb.Face(buf.getvalue()))
text, split = "by ProairetOS", len("by Proairet")
b = hb.Buffer(); b.add_str(text); b.guess_segment_properties(); hb.shape(hbfont, b, {"kern": True, "liga": False})
glyphs = font.getGlyphSet(); order = font.getGlyphOrder()
x = 0; parts = ([], []); minx = miny = 1e9; maxx = maxy = -1e9
for info, pos in zip(b.glyph_infos, b.glyph_positions):
    name = order[info.codepoint]
    pen = SVGPathPen(glyphs)
    glyphs[name].draw(TransformPen(pen, (1, 0, 0, -1, x + pos.x_offset, -pos.y_offset)))
    parts[0 if info.cluster < split else 1].append(pen.getCommands())
    bounds = BoundsPen(glyphs); glyphs[name].draw(bounds)
    if bounds.bounds:
        a, bb, c, dd = bounds.bounds
        minx, maxx = min(minx, a + x), max(maxx, c + x)
        miny, maxy = min(miny, bb), max(maxy, dd)
    x += pos.x_advance
pad = 4
view = f"{minx - pad:.0f} {-maxy - pad:.0f} {maxx - minx + 2 * pad:.0f} {maxy - miny + 2 * pad:.0f}"
for name, paths in (("by", parts[0]), ("os", parts[1])):
    (here / f"vela-byline-{name}.svg").write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{view}"><path d="{"".join(paths)}"/></svg>\n')
print("viewBox", view)
