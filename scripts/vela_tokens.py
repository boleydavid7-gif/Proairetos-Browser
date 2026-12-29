"""The design system (vela/tokens.css) for a page of the browser, which carries no attribute of the window's."""
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent


def page_tokens() -> str:
    """The setting itself says which colors are in use, instead of the window's vela-colors attribute."""
    tokens = (HERE / "vela/tokens.css").read_text(encoding="utf-8")
    system = re.compile(r':root\[vela-colors="system"\] (\{[^}]*\})')
    if len(system.findall(tokens)) != 1:
        raise SystemExit("tokens.css should set the system colors in one place")
    return system.sub(r'@media -moz-pref("vela.theme.colors", "system") { :root \1 }', tokens).replace(":root[vela-colors]", ":root")


def pages_sheet() -> str:
    """vela/pages.css: the browser's own pages and dialogs, and nothing else, named once in VelaPalette.sys.mjs."""
    names = re.search(r"const DOCUMENTS = `([^`]+)`;", (HERE / "vela/VelaPalette.sys.mjs").read_text(encoding="utf-8"))
    if not names or "http" in names.group(1):
        raise SystemExit("VelaPalette.sys.mjs should name the browser's own documents, and no website")
    parts = [page_tokens(), *((HERE / name).read_text(encoding="utf-8") for name in ("vela-roles.css", "vela-pages.css"))]
    return "@-moz-document " + " ".join(names.group(1).split()) + " {\n" + "\n".join(parts) + "}\n"
