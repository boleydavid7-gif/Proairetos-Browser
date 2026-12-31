#!/usr/bin/env python3
"""Every picture of Vela's logo (the owner's choice, December 31, 2026): the owner's V ribbon in a ring, in ProairetOS's gold,
brown and cream, on a dark disc, as draw-vela-logo.py draws it. The pictures here are the source: never recolored.

    make-vela-logo.py    writes the rest from scripts/vela-logo.png and, for 32 px and under, scripts/vela-logo-small.png,
                         where the ribbon fills more of the disc (needs Pillow)

vela.svg (icons), vela-icon.svg (the system's scalable icon), vela-page.svg (new tab page, pages) and vela-small.svg (the window) hold the picture itself, so everything that takes
an SVG keeps working.
"""
import base64
import io
from pathlib import Path

from PIL import Image

here = Path(__file__).resolve().parent
master = here / "vela-logo.png"
smaller = here / "vela-logo-small.png"


def scaled(size: int, fill: float = 1, small: bool = False) -> Image.Image:
    logo = Image.open(smaller if small or size <= 32 else master).convert("RGBA")
    inner = max(1, round(size * fill))
    # Premultiplied while it shrinks, so the edge takes no color from what is transparent.
    mark = logo.convert("RGBa").resize((inner, inner), Image.LANCZOS).convert("RGBA")
    if inner == size:
        return mark
    out = Image.new("RGBA", (size, size))
    out.paste(mark, ((size - inner) // 2,) * 2)
    return out


def svg(size: int, small: bool = False) -> str:
    data = io.BytesIO()
    scaled(size, small=small).save(data, "PNG", optimize=True)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="128" height="128" viewBox="0 0 128 128">'
            f'<image width="128" height="128" xlink:href="data:image/png;base64,{base64.b64encode(data.getvalue()).decode()}"/></svg>\n')


def write() -> None:
    (here / "vela.svg").write_text(svg(512))
    # The system's icon: ProairetOS shows no program icon over 192 KB, and other docks draw a small one sooner.
    (here / "vela-icon.svg").write_text(svg(256))
    (here / "vela-page.svg").write_text(svg(240))
    (here / "vela-small.svg").write_text(svg(80, small=True))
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
    write()
