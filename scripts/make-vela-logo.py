#!/usr/bin/env python3
"""Every picture of Vela's logo, from the owner's artwork (December 30, 2026). The logo is that picture: never redrawn,
recolored or traced.

    make-vela-logo.py --cut ARTWORK   cuts the round mark out of the artwork's soft halo into scripts/vela-logo.png
    make-vela-logo.py                 writes the rest from scripts/vela-logo.png (needs Pillow)

vela.svg (icons), vela-icon.svg (the system's scalable icon), vela-page.svg (new tab page, pages) and vela-small.svg (the window) hold the picture itself, so everything that takes
an SVG keeps working.
"""
import base64
import io
import sys
from pathlib import Path

from PIL import Image, ImageDraw

here = Path(__file__).resolve().parent
master = here / "vela-logo.png"


def cut(artwork: str) -> None:
    import numpy as np

    art = Image.open(artwork).convert("RGBA")
    solid = art.getchannel("A").point(lambda a: 255 if a > 250 else 0)
    # The mark is the solid part around the middle; the halo and specks outside it are not.
    ImageDraw.floodfill(solid, (art.width // 2, art.height // 2), 128)
    mark = np.asarray(solid) == 128
    rows, columns = np.nonzero(mark)
    cx, cy = (columns.min() + columns.max()) / 2, (rows.min() + rows.max()) / 2
    # The artwork's edge breaks up into its halo. Its distance from the middle, all the way round, is evened out and taken a
    # few pixels in, so the outline is one smooth curve that holds only the mark.
    angles = np.linspace(0, 2 * np.pi, 1440, endpoint=False)
    steps = np.arange(200, max(art.size) // 2)
    x = np.clip((cx + np.outer(np.cos(angles), steps)).round().astype(int), 0, art.width - 1)
    y = np.clip((cy + np.outer(np.sin(angles), steps)).round().astype(int), 0, art.height - 1)
    inside = mark[y, x]
    reach = steps[inside.shape[1] - 1 - np.argmax(inside[:, ::-1], axis=1)].astype(float)
    waves = np.fft.rfft(reach)
    waves[5:] = 0
    even = np.fft.irfft(waves, len(reach))
    even -= max(3.0, float(np.percentile(even - reach, 97)))
    scale = 4
    edge = Image.new("L", (art.width * scale, art.height * scale))
    ImageDraw.Draw(edge).polygon([((cx + r * np.cos(a) + 0.5) * scale, (cy + r * np.sin(a) + 0.5) * scale) for a, r in zip(angles, even)], fill=255)
    alpha = edge.resize(art.size, Image.LANCZOS)
    art.putalpha(alpha)
    art = art.crop(alpha.getbbox())
    side = round(max(art.size) * 1.04)
    out = Image.new("RGBA", (side, side))
    out.paste(art, ((side - art.width) // 2, (side - art.height) // 2))
    out.save(master, optimize=True)


def scaled(size: int, fill: float = 1) -> Image.Image:
    logo = Image.open(master).convert("RGBA")
    inner = max(1, round(size * fill))
    # Premultiplied while it shrinks, so the edge takes no color from what is transparent.
    small = logo.convert("RGBa").resize((inner, inner), Image.LANCZOS).convert("RGBA")
    if inner == size:
        return small
    out = Image.new("RGBA", (size, size))
    out.paste(small, ((size - inner) // 2,) * 2)
    return out


def svg(size: int) -> str:
    data = io.BytesIO()
    scaled(size).save(data, "PNG", optimize=True)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="128" height="128" viewBox="0 0 128 128">'
            f'<image width="128" height="128" xlink:href="data:image/png;base64,{base64.b64encode(data.getvalue()).decode()}"/></svg>\n')


def write() -> None:
    (here / "vela.svg").write_text(svg(512))
    # The system's icon: ProairetOS shows no program icon over 192 KB, and other docks draw a small one sooner.
    (here / "vela-icon.svg").write_text(svg(256))
    (here / "vela-page.svg").write_text(svg(240))
    (here / "vela-small.svg").write_text(svg(80))
    for folder in (here.parent / "configs/branding/release", here.parent / "configs/branding/twilight"):
        for size in (16, 22, 24, 32, 48, 64, 128, 256, 512, 1024):
            scaled(size).save(folder / f"logo{size}.png", optimize=True)
        scaled(256).save(folder / "logo.png", optimize=True)
        scaled(1024, 0.82).save(folder / "logo-mac.png", optimize=True)
        for name in ("PrivateBrowsing_150", "PrivateBrowsing_70", "VisualElements_150", "VisualElements_70"):
            width, height = Image.open(folder / f"{name}.png").size
            out = Image.new("RGBA", (width, height))
            mark = scaled(round(min(width, height) * 0.62))
            out.paste(mark, ((width - mark.width) // 2, (height - mark.height) // 2))
            out.save(folder / f"{name}.png", optimize=True)
        for name in ("firefox", "firefox64"):
            sizes = sorted(Image.open(folder / f"{name}.ico").info["sizes"])
            scaled(sizes[-1][0]).save(folder / f"{name}.ico", sizes=sizes)
        scaled(1024, 0.82).save(folder / "firefox.icns")
        # The Windows installer's side picture, on Vela's dark ground.
        side = Image.new("RGBA", Image.open(folder / "wizWatermark.bmp").size, "#171b21")
        mark = scaled(100)
        side.alpha_composite(mark, ((side.width - mark.width) // 2, 80))
        side.convert("RGB").save(folder / "wizWatermark.bmp")
        content = folder / "content"
        for name in ("about-logo", "about-logo-private"):
            for suffix in ("", "@2x"):
                file = content / f"{name}{suffix}.png"
                scaled(Image.open(file).width).save(file, optimize=True)
            (content / f"{name}.svg").write_text(svg(256))


if __name__ == "__main__":
    if sys.argv[1:2] == ["--cut"]:
        cut(sys.argv[2])
    write()
