"""Starts a patched Vela on a virtual screen and drives it: a small Marionette client and what the tests share.

Nothing here is packaged. The browser runs in a profile, runtime folder and configuration folder of its own.
"""
from __future__ import annotations

import http.server
import json
import os
import shutil
import signal
import socket
import subprocess
import tempfile
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FAKE_APP = Path("/opt/Proairetos/proairetos")
# Stands in for ProairetOS: notes what it was asked, then answers, fails or stays silent, as the test says.
FAKE = """#!/bin/sh
# vela-test stand-in
printf '%s\\n' "$@" --- >> "$XDG_RUNTIME_DIR/asked"
mode=$(cat "$XDG_RUNTIME_DIR/mode" 2>/dev/null)
[ "$mode" = fail ] && exit 3
[ "$mode" = silent ] && exit 0
for each in "$@"; do case "$each" in --proairetos-open-token=*) : > "$XDG_RUNTIME_DIR/proairetos-vela/open-${each#*=}";; esac; done
exit 0
"""


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Vela:
    def __init__(self, app: Path, session: bool = True, size: tuple[int, int] = (1280, 860), prefs: dict | None = None, environment: dict | None = None, palette: dict | None = None):
        self.folder = Path(tempfile.mkdtemp(prefix="vela-test-"))
        self.runtime, self.config, self.profile = (self.folder / name for name in ("runtime", "config", "profile"))
        for each in (self.runtime, self.config, self.profile):
            each.mkdir(mode=0o700)
        self.shared = self.runtime / "proairetos-vela"
        self.port = free_port()
        settings = {
            "marionette.port": self.port, "datareporting.policy.dataSubmissionEnabled": False, "browser.tabs.warnOnClose": False,
            "network.captive-portal-service.enabled": False, "browser.sessionstore.resume_from_crash": False,
            # Automation turns the new tab page's own parts off; here it is what is looked at.
            "browser.newtabpage.activity-stream.testing.shouldInitializeFeeds": True,
            "browser.tabs.inTitlebar": 1, "browser.aboutConfig.showWarning": False, "vela.first.done": True, **(prefs or {}),
        }
        (self.profile / "user.js").write_text("".join(f"user_pref({json.dumps(k)}, {json.dumps(v)});\n" for k, v in settings.items()))
        if session:
            self.shared.mkdir(mode=0o700)
            self.can("answer", "capture", "note-text", "long", "sync")
        if palette:
            gtk = self.config / "gtk-3.0"
            gtk.mkdir()
            (gtk / "gtk.css").write_text(gtk_block(palette))
        # Xvfb picks a free display and writes its number.
        read, write = os.pipe()
        self.screen = subprocess.Popen(["Xvfb", "-displayfd", str(write), "-screen", "0", "2700x1500x24", "-nolisten", "tcp"], pass_fds=[write], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        os.close(write)
        with os.fdopen(read) as number:
            self.display = ":" + number.readline().strip()
        env = {**os.environ, "DISPLAY": self.display, "XDG_RUNTIME_DIR": str(self.runtime), "XDG_CONFIG_HOME": str(self.config), "MOZ_REMOTE_ALLOW_SYSTEM_ACCESS": "1",
               "MOZ_DISABLE_AUTO_SAFE_MODE": "1", "LIBGL_ALWAYS_SOFTWARE": "1", "no_proxy": "127.0.0.1,localhost",
               "XDG_CURRENT_DESKTOP": "Proairetos:labwc" if session else "GNOME", **(environment or {})}
        env.pop("WAYLAND_DISPLAY", None)
        program = next(each for each in (app / "vela", app / "zen") if each.exists())
        self.log = self.folder / "browser.log"
        time.sleep(0.6)
        self.output = self.log.open("w")
        self.process = subprocess.Popen([str(program), "--no-remote", "--marionette", "--profile", str(self.profile), "--width", str(size[0]), "--height", str(size[1])],
                                        env=env, stdout=self.output, stderr=subprocess.STDOUT, start_new_session=True)
        self._connect()
        self.wait("return document.documentElement.getAttribute('vela-ready')", "the window")
        # Zen's sweep over a new window takes clicks while it plays.
        self.js("await sleep(600)")
        self.wait("return !document.getElementById('zen-update-animation-border')", "Zen's opening animation")

    # ---------- Marionette ----------
    def _connect(self) -> None:
        end = time.time() + 45
        while True:
            try:
                self.socket = socket.create_connection(("127.0.0.1", self.port), 5)
                break
            except OSError:
                if time.time() > end or self.process.poll() is not None:
                    raise RuntimeError("Vela did not start:\n" + self.log.read_text()[-2000:])
                time.sleep(0.2)
        self.socket.settimeout(25)
        self.sent, self.buffer = 0, b""
        self._read()
        self.command("WebDriver:NewSession", {"capabilities": {"alwaysMatch": {}}})
        self.command("Marionette:SetContext", {"value": "chrome"})

    def _read(self):
        while b":" not in self.buffer:
            self.buffer += self.socket.recv(65536) or self._gone()
        length, self.buffer = self.buffer.split(b":", 1)
        while len(self.buffer) < int(length):
            self.buffer += self.socket.recv(1 << 20) or self._gone()
        data, self.buffer = self.buffer[: int(length)], self.buffer[int(length):]
        return json.loads(data)

    def _gone(self):
        raise RuntimeError("Vela closed:\n" + self.log.read_text()[-2000:])

    def command(self, name: str, parameters: dict | None = None):
        self.sent += 1
        data = json.dumps([0, self.sent, name, parameters or {}]).encode()
        self.socket.sendall(str(len(data)).encode() + b":" + data)
        answer = self._read()
        if answer[2]:
            raise RuntimeError(f"{answer[2].get('message')}\n{(answer[2].get('stacktrace') or '')[:500]}")
        return answer[3]

    def js(self, code: str, *args):
        """Runs `code` as an async function in the browser window; its `return` comes back."""
        script = ("const done = arguments[arguments.length - 1]; const args = [...arguments].slice(0, -1);"
                  "const sleep = ms => new Promise(r => setTimeout(r, ms));"
                  "(async () => {" + code + "})().then(v => done({ v }), e => done({ e: `${e}\\n${e?.stack ?? ''}`.slice(0, 700) }));")
        value = self.command("WebDriver:ExecuteAsyncScript", {"script": script, "args": list(args), "scriptTimeout": 20000, "sandbox": None})["value"]
        if "e" in value:
            raise RuntimeError(value["e"])
        return value.get("v")

    def page(self, code: str, *args, match: str = "about:newtab"):
        """Runs `code` in the last tab whose address begins with `match`, as the page itself would."""
        self.command("Marionette:SetContext", {"value": "content"})
        try:
            for handle in reversed(self.command("WebDriver:GetWindowHandles")):
                self.command("WebDriver:SwitchToWindow", {"handle": handle, "focus": False})
                if self.command("WebDriver:GetCurrentURL")["value"].startswith(match):
                    return self.command("WebDriver:ExecuteScript", {"script": code, "args": list(args)})["value"]
            raise AssertionError(f"No page at {match}")
        finally:
            self.command("Marionette:SetContext", {"value": "chrome"})

    def drag(self, start: tuple[float, float], end: tuple[float, float]) -> None:
        """A real drag with the mouse, in steps, as a hand moves."""
        self.pointer("mousemove", "--sync", *(str(round(n)) for n in start))
        self.pointer("mousedown", "1")
        for step in range(1, 9):
            self.pointer("mousemove", *(str(round(a + (b - a) * step / 8)) for a, b in zip(start, end)))
            time.sleep(0.03)
        self.pointer("mouseup", "1")

    def wait(self, code: str, what: str, *args, seconds: float = 20):
        end = time.time() + seconds
        while time.time() < end:
            value = self.js(code, *args)
            if value:
                return value
            time.sleep(0.15)
        raise AssertionError(f"Waited {seconds} s for {what}")

    # ---------- What the tests ask ----------
    def shot(self, file: Path | str, width: int | None = None, height: int | None = None) -> None:
        if width:
            self.js("window.moveTo(0, 0); window.resizeTo(args[0], args[1]); await sleep(700)", width, height)
        x, y, w, h = self.js("return [mozInnerScreenX, mozInnerScreenY, innerWidth, innerHeight].map(Math.round)")
        subprocess.run(["import", "-display", self.display, "-window", "root", "-crop", f"{w}x{h}+{x}+{y}", "+repage", str(file)], check=True)

    def click(self, x: float, y: float, button: int = 1) -> None:
        """A real click on the virtual screen."""
        # A move to where the pointer already is never ends.
        self.pointer("mousemove", str(round(x) + 5), str(round(y) + 5))
        self.pointer("mousemove", "--sync", str(round(x)), str(round(y)))
        self.pointer("click", str(button))

    def pointer(self, *arguments: str) -> None:
        subprocess.run(["xdotool", *arguments], env={**os.environ, "DISPLAY": self.display}, check=True, timeout=10)

    def key(self, *arguments: str) -> None:
        """Real keys. There is no window manager on the virtual screen, so keys go to the window under the pointer."""
        x, y = self.js("return [mozInnerScreenX + innerWidth / 2, mozInnerScreenY + innerHeight - 6].map(Math.round)")
        self.pointer("mousemove", str(x), str(y))
        self.pointer(*arguments)

    def can(self, *abilities: str, vela: dict | None = None, send: tuple[str, ...] = ()) -> None:
        (self.shared / "app.json").write_text(json.dumps({"format": 1, "can": list(abilities), "vela": vela, "send": list(send)}))

    def mode(self, value: str) -> None:
        (self.runtime / "mode").write_text(value)

    def asked(self) -> list[list[str]]:
        file = self.runtime / "asked"
        return [each.strip().split("\n") for each in file.read_text().split("---\n") if each.strip()] if file.exists() else []

    def forget(self) -> None:
        (self.runtime / "asked").unlink(missing_ok=True)

    def errors(self) -> list[str]:
        """What Vela's own code complained of, in the browser's log."""
        return [line for line in self.log.read_text(errors="replace").splitlines() if "error" in line.lower() and "vela" in line.lower()]

    def close(self) -> None:
        try:
            self.command("Marionette:Quit", {"flags": ["eForceQuit"]})
        except (RuntimeError, OSError):
            pass
        try:
            self.process.wait(8)
        except subprocess.TimeoutExpired:
            os.killpg(self.process.pid, signal.SIGKILL)
            self.process.wait(5)
        self.screen.terminate()
        self.screen.wait(5)
        self.output.close()
        self.socket.close()
        shutil.rmtree(self.folder, ignore_errors=True)


def gtk_block(palette: dict) -> str:
    """The colors as ProairetOS writes them for other programs (packages/desktop-app/theme.cjs)."""
    names = {"page": "window_bg_color", "surface": "view_bg_color", "raised": "card_bg_color", "text": "window_fg_color", "accent": "accent_bg_color"}
    lines = "\n".join(f"@define-color {names[role]} {color};" for role, color in palette.items())
    return f"/* proairetos-session begin: written at sign-in */\n{lines}\n/* proairetos-session end */\n"


class FakeApp:
    """Puts the stand-in where ProairetOS is installed, and takes it away. Never over the real one."""

    def __enter__(self):
        if FAKE_APP.exists() and "vela-test stand-in" not in FAKE_APP.read_text(errors="ignore")[:200]:
            raise SystemExit("ProairetOS is installed here; run these tests on another computer.")
        FAKE_APP.parent.mkdir(parents=True, exist_ok=True)
        made = FAKE_APP.with_name(f"stand-in-{os.getpid()}")
        made.write_text(FAKE)
        made.chmod(0o755)
        made.replace(FAKE_APP)
        return self

    def __exit__(self, *_):
        # The stand-in stays while another test file may be using it; the next run writes it again.
        pass


class Site:
    """A few pages on this computer for the tests."""

    PAGES = {
        "/": "<title>Lentil soup</title><p id=words>Soak the lentils overnight.</p><a id=link href='/two'>A second page</a><a id=app href='https://proairetos.com/soma/'>Soma</a>",
        "/recipe": "<title>Soup page</title><meta property='og:site_name' content='Kitchen'><script type='application/ld+json'>{\"@type\": \"Recipe\", \"name\": \"Soup\"}</script><p>Boil it.</p><p hidden>Not shown</p>",
        "/two": "<title>Second page</title><p>Two</p>",
        "/jump": "<title>Jump</title><script>location.href='https://proairetos.com/soma/#capture=words'</script>",
    }

    def __enter__(self):
        pages = self.PAGES

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                body = pages.get(self.path.split("?")[0], f"<title>Page {self.path}</title><p>{self.path}</p>").encode()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_):
                pass

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        return self

    def __exit__(self, *_):
        self.server.shutdown()
