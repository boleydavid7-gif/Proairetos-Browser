#!/usr/bin/env bash
# Shows Vela's look without building Firefox: downloads the official Zen release Vela is based on, puts Vela into a
# copy of its app archive the way apply-vela-native.sh puts it into the build (files under chrome://browser/content/,
# browser.xhtml linking vela-styles.css and vela-native.js, vela-home.css at the end of the new tab stylesheets),
# and starts it with Vela's settings in its own profile. Nothing outside .vela-preview/ is changed.
#
#   scripts/vela-preview.sh                      start it on this screen
#   scripts/vela-preview.sh --shot out.png       start it on a virtual screen (Xvfb) and save a picture after 15 s
#   ZEN_VERSION=1.24.3b scripts/vela-preview.sh  another Zen release (Linux x86-64)
#
# Needs curl, unzip, zip and python3; --shot also needs Xvfb and ImageMagick's import.
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
version="${ZEN_VERSION:-1.24.3b}"
work="$root/.vela-preview"
shot=""
if [ "${1:-}" = "--shot" ]; then shot="${2:?--shot needs a file name}"; fi
width="${VELA_PREVIEW_WIDTH:-1560}"
height="${VELA_PREVIEW_HEIGHT:-900}"
display="${VELA_PREVIEW_DISPLAY:-87}"
[[ "$width" =~ ^[0-9]{3,4}$ && "$height" =~ ^[0-9]{3,4}$ && "$display" =~ ^[0-9]{2,3}$ ]] || { echo "Preview dimensions or display number are invalid." >&2; exit 1; }
screen_width=$width
screen_height=$height
for tool in curl unzip zip python3 setsid; do command -v "$tool" >/dev/null || { echo "Missing: $tool" >&2; exit 1; }; done

mkdir -p "$work"
if [ ! -x "$work/zen-$version/zen" ]; then
  echo "Downloading Zen $version (official release, about 110 MB)…"
  curl -fL --proto '=https' -o "$work/zen.tar.xz" \
    "https://github.com/zen-browser/desktop/releases/download/$version/zen.linux-x86_64.tar.xz"
  rm -rf "$work/zen-$version" "$work/unpack"
  mkdir -p "$work/unpack"
  tar -xJf "$work/zen.tar.xz" -C "$work/unpack"
  mv "$work/unpack/zen" "$work/zen-$version"
  rm -rf "$work/unpack" "$work/zen.tar.xz"
  cp "$work/zen-$version/browser/omni.ja" "$work/omni-$version.ja"
fi

# A fresh copy of the release's archive each time, with Vela put in.
omni="$work/omni"
rm -rf "$omni"; mkdir -p "$omni"
(cd "$omni" && unzip -q "$work/omni-$version.ja" 2>/dev/null) || true
test -f "$omni/chrome/browser/content/browser/browser.xhtml" || { echo "Could not read Zen's app archive." >&2; exit 1; }
python3 "$root/scripts/build-vela-home.py" "$work/vela-home.css"
python3 "$root/scripts/vela-overlay.py" window "$omni" "$work/vela-home.css"
python3 "$root/scripts/vela-overlay.py" brand "$omni"
rm -f "$work/zen-$version/browser/omni.ja"
(cd "$omni" && zip -q -r -0 "$work/zen-$version/browser/omni.ja" .)

# Vela's settings, which the build compiles in from prefs/: here they go into the preview profile.
profile="$work/profile-${width}x${height}"
mkdir -p "$profile"
python3 "$root/scripts/vela-overlay.py" prefs "$profile/user.js" user

if [ -z "$shot" ]; then
  exec "$work/zen-$version/zen" --no-remote --profile "$profile" "about:newtab"
fi
command -v Xvfb >/dev/null && command -v import >/dev/null || { echo "--shot needs Xvfb and ImageMagick." >&2; exit 1; }
Xvfb ":${display}" -screen 0 "${screen_width}x${screen_height}x24" >/dev/null 2>&1 & xvfb=$!
sleep 1
DISPLAY=":${display}" setsid "$work/zen-$version/zen" --no-remote --profile "$profile" --width "$width" --height "$height" "about:newtab" >/dev/null 2>&1 & browser=$!
trap 'kill -- -"$browser" 2>/dev/null || kill "$browser" 2>/dev/null || true; kill "$xvfb" 2>/dev/null || true; wait "$browser" "$xvfb" 2>/dev/null || true' EXIT
if command -v xdotool >/dev/null; then
  window=""
  for _ in {1..20}; do
    window=$(DISPLAY=":${display}" xdotool search --onlyvisible --class zen 2>/dev/null | head -n 1 || true)
    [ -n "$window" ] && break
    sleep 0.5
  done
  if [ -z "$window" ]; then
    echo "Could not find the Zen preview window on display :${display}." >&2
    exit 1
  fi
  DISPLAY=":${display}" xdotool windowmove "$window" 0 0
  DISPLAY=":${display}" xdotool windowsize "$window" "$width" "$height"
  # Zen may open its hosted welcome page before honoring the requested startup URL.
  # Navigate the visible window directly so the screenshot always tests Vela's real new-tab page.
  DISPLAY=":${display}" xdotool windowfocus --sync "$window"
  DISPLAY=":${display}" xdotool key --clearmodifiers ctrl+l
  DISPLAY=":${display}" xdotool type --clearmodifiers --delay 15 "about:newtab"
  DISPLAY=":${display}" xdotool key --clearmodifiers --delay 100 Return
fi
sleep 15
DISPLAY=":${display}" import -window root "$shot"
echo "Saved $shot"
