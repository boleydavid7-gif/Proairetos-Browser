#!/usr/bin/env python3
"""Compares the Zen release Vela is built on with the newest one, and its Firefox with Mozilla's newest release.

  vela-upstream.py check <release.json> <firefox_versions.json> [--candidate out.json]
      release.json: GitHub's answer for zen-browser/desktop's latest release
      firefox_versions.json: https://product-details.mozilla.org/1.0/firefox_versions.json
      Prints what was found. Exit 0: current; 3: a newer Zen or Firefox is out; 1: an answer could not be read.
  vela-upstream.py engine <application folder>
      Prints the Firefox version the unpacked release is built on.
"""
from __future__ import annotations

import configparser
import json
import re
import sys
from pathlib import Path

PINNED = Path(__file__).resolve().parent / "vela-release.json"
ARCHIVE = "zen.linux-x86_64.tar.xz"


def numbers(version: str) -> tuple[int, ...]:
    if not re.fullmatch(r"\d+(\.\d+){1,3}[a-z]?", version or ""):
        raise ValueError(f"not a version: {version!r}")
    return tuple(int(part) for part in re.findall(r"\d+", version))


def compare(pinned: dict, release: dict, firefox: dict) -> dict:
    """What is newer upstream. Raises ValueError when an answer is not what it should be, never guesses."""
    latest, mozilla = release.get("tag_name"), firefox.get("LATEST_FIREFOX_VERSION")
    if release.get("draft") or release.get("prerelease"):
        raise ValueError("the latest Zen release is not a finished one")
    zen_newer = numbers(latest) > numbers(pinned["zen"])
    result = {"pinned": pinned["zen"], "latest": latest, "firefox": pinned["firefox"], "mozilla": mozilla,
              "zen_newer": zen_newer, "firefox_behind": numbers(mozilla) > numbers(pinned["firefox"]), "candidate": None}
    if zen_newer:
        asset = next((each for each in release.get("assets", []) if each.get("name") == ARCHIVE), None)
        digest = re.fullmatch(r"sha256:([0-9a-f]{64})", (asset or {}).get("digest") or "")
        if not digest:
            raise ValueError("the newer Zen release has no recorded SHA-256")
        result["candidate"] = {"zen": latest, "sha256": digest[1]}
    return result


def main(arguments: list[str]) -> int:
    if arguments[:1] == ["engine"] and len(arguments) == 2:
        ini = configparser.ConfigParser()
        ini.read(Path(arguments[1]) / "platform.ini")
        version = ini["Build"]["Milestone"]
        numbers(version)
        print(version)
        return 0
    if arguments[:1] != ["check"] or len(arguments) not in (3, 5):
        print(__doc__, file=sys.stderr)
        return 1
    try:
        found = compare(*(json.loads(Path(each).read_text()) for each in (PINNED, *arguments[1:3])))
    except (ValueError, KeyError, OSError) as error:
        print(f"Upstream could not be read: {error}")
        return 1
    print(f"Zen: Vela uses {found['pinned']}, the newest is {found['latest']}.")
    print(f"Firefox: Vela uses {found['firefox']}, the newest is {found['mozilla']}.")
    if found["firefox_behind"]:
        print("Read https://www.mozilla.org/en-US/security/advisories/ for what the newer Firefox fixes.")
    if len(arguments) == 5 and arguments[3] == "--candidate" and found["candidate"]:
        Path(arguments[4]).write_text(json.dumps(found["candidate"]) + "\n")
    return 3 if found["zen_newer"] or found["firefox_behind"] else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
