#!/usr/bin/env bash
# Makes vela_<version>_amd64.deb for ProairetOS and Ubuntu without building Firefox: the official Zen release Vela is
# based on (pinned by its SHA-256 in vela-release.json), with Vela put in by vela-overlay.py: the window and new tab
# page, Vela's settings, the Vela name in English and Vela's icons. It installs to /opt/vela with `vela` on the path,
# a launcher, and the browser alternatives. Updates come with the package (apt or the ProairetOS update); the release's
# own updater is turned off by policy.
#
#   scripts/package-vela-deb.sh [out dir]           default: dist/
#
# Vela's own version is in scripts/vela-version: 1.0-beta1, then 1.0, 1.0.1, 1.1. Every release needs a new one. The
# package's version has an epoch (1:1.0~beta1), since Vela's first packages were numbered after Zen (1.28b-vela18) and
# would sort above 1.0 for good; the file's name leaves it out, and ProairetOS's computer.cjs (velaVersion) puts it back.
# Needs curl, unzip, zip, python3, rsvg-convert (librsvg2-bin), dpkg-deb and node.
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
out="${1:-$root/dist}"
for tool in curl unzip zip python3 rsvg-convert dpkg-deb sha256sum node; do
  command -v "$tool" >/dev/null || { echo "Missing: $tool" >&2; exit 1; }
done
read -r zen sum < <(python3 -c 'import json;d=json.load(open("scripts/vela-release.json"));print(d["zen"],d["sha256"])')
own="$(cat scripts/vela-version)"
[[ "$own" =~ ^[1-9][0-9]*\.[0-9]+(\.[0-9]+)?(-beta[1-9][0-9]*)?$ ]] || { echo "scripts/vela-version is not a version: $own" >&2; exit 1; }
version="1:${own/-beta/~beta}"
work="$root/.vela-package"
stage="$work/stage"
rm -rf "$stage"; mkdir -p "$work" "$out"

tarball="$work/zen-$zen.tar.xz"
if [ ! -f "$tarball" ] || ! echo "$sum  $tarball" | sha256sum -c --status; then
  echo "Downloading Zen $zen…"
  curl -fL --proto '=https' -o "$tarball.part" \
    "https://github.com/zen-browser/desktop/releases/download/$zen/zen.linux-x86_64.tar.xz"
  mv "$tarball.part" "$tarball"
fi
echo "$sum  $tarball" | sha256sum -c --status || { echo "The Zen release does not match its pinned checksum." >&2; exit 1; }

mkdir -p "$stage/opt"
tar -xJf "$tarball" -C "$stage/opt"
mv "$stage/opt/zen" "$stage/opt/vela"
app="$stage/opt/vela"
# The program runs under Vela's name (Task Manager and process lists); its helper processes are the same file.
mv "$app/zen" "$app/vela"; mv "$app/zen-bin" "$app/vela-bin"

# Both app archives: the browser's (window, new tab page, Zen's strings) and the toolkit's (Firefox's own strings).
python3 scripts/build-vela-home.py "$work/vela-home.css"
for archive in "$app/browser/omni.ja" "$app/omni.ja"; do
  unpacked="$work/omni"
  rm -rf "$unpacked"; mkdir -p "$unpacked"
  (cd "$unpacked" && unzip -q "$archive" 2>/dev/null) || true
  if [ "$archive" = "$app/browser/omni.ja" ]; then
    python3 scripts/vela-overlay.py window "$unpacked" "$work/vela-home.css"
  else
    python3 scripts/vela-overlay.py sites "$unpacked"
  fi
  python3 scripts/vela-overlay.py brand "$unpacked"
  python3 scripts/vela-overlay.py debrand "$unpacked"
  rm -f "$archive"
  (cd "$unpacked" && zip -q -r -0 -X "$archive" .)
done
rm -rf "$work/omni"
python3 scripts/vela-overlay.py newtab "$app" "$work/vela-home.css"
python3 scripts/vela-overlay.py icons "$app"
# The release's own description (read by about:support and crash reports) names Vela.
sed -i -e 's/^Vendor=.*/Vendor=ProairetOS/' -e 's/^Name=.*/Name=Vela/' -e '/^SourceRepository=/d' -e '/^\[AppUpdate\]/,$d' "$app/application.ini"
mkdir -p "$app/browser/defaults/preferences" "$app/distribution"
# Says that this Vela opens an installed website in a window of its own (ProairetOS's computer.cjs looks for it).
: > "$app/site-windows"
python3 scripts/vela-overlay.py prefs "$app/browser/defaults/preferences/vela-prefs.js" default
# The installed version, shown in Vela settings beside the last update check.
printf 'pref("vela.package.version", "%s");\n' "$version" >> "$app/browser/defaults/preferences/vela-prefs.js"
cat > "$app/distribution/policies.json" <<'JSON'
{
  "policies": {
    "DisableAppUpdate": true,
    "DisableFirefoxAccounts": true,
    "DontCheckDefaultBrowser": true
  }
}
JSON
# Without the updater, nothing in the folder fetches or applies updates (the package does).
rm -rf "$app/updater" "$app/updater.ini" "$app/update-settings.ini" "$app/updates" "$app/precomplete" "$app/removed-files"

mkdir -p "$stage/usr/bin" "$stage/usr/share/applications"
cat > "$stage/usr/bin/vela" <<'SH'
#!/bin/sh
# Vela's windows call themselves "vela" (the X11 class and the Wayland app id), so docks and the ProairetOS session
# match them to vela.desktop and show Vela's icon. The profile folder keeps Zen's name (~/.config/zen).
#
# Every Vela package is the same Zen release with the same compiled build id, and Firefox keeps a profile's startup
# cache (Vela's window script and styles with it) until that id changes, so an update went on running the old Vela.
# The first start of a new package clears those caches. Never while Vela runs: it would write its old cache back as it
# closes, so the stamp waits for a start with no Vela open.
stamp="${XDG_CACHE_HOME:-$HOME/.cache}/zen/vela-package"
package=@VELA_VERSION@
if [ "$(cat "$stamp" 2>/dev/null)" != "$package" ] && ! pgrep -u "$(id -u)" -f '^/opt/vela/vela' >/dev/null 2>&1; then
  for dir in "${XDG_CACHE_HOME:-$HOME/.cache}"/zen/*/startupCache "${XDG_CONFIG_HOME:-$HOME/.config}"/zen/*/startupCache; do
    [ -d "$dir" ] && rm -rf -- "$dir"
  done
  mkdir -p "${stamp%/*}" && printf '%s\n' "$package" > "$stamp"
fi
exec /opt/vela/vela --name vela --class vela "$@"
SH
sed -i "s/@VELA_VERSION@/$version/" "$stage/usr/bin/vela"
chmod 755 "$stage/usr/bin/vela"
cat > "$stage/usr/share/applications/vela.desktop" <<'DESKTOP'
[Desktop Entry]
Version=1.0
Type=Application
Name=Vela
GenericName=Web Browser
Comment=Browse the web
Exec=vela %u
Icon=vela
Terminal=false
StartupNotify=true
StartupWMClass=vela
Categories=Network;WebBrowser;
MimeType=text/html;text/xml;application/xhtml+xml;application/pdf;x-scheme-handler/http;x-scheme-handler/https;
Keywords=Internet;WWW;Browser;Web;
Actions=new-window;new-private-window;

[Desktop Action new-window]
Name=New Window
Exec=vela --new-window %u

[Desktop Action new-private-window]
Name=New Private Window
Exec=vela --private-window %u
DESKTOP
for size in 16 22 24 32 48 64 128 256 512; do
  mkdir -p "$stage/usr/share/icons/hicolor/${size}x${size}/apps"
  rsvg-convert -w "$size" -h "$size" scripts/vela.svg -o "$stage/usr/share/icons/hicolor/${size}x${size}/apps/vela.png"
done
mkdir -p "$stage/usr/share/icons/hicolor/scalable/apps" "$stage/usr/share/doc/vela"
cp scripts/vela-icon.svg "$stage/usr/share/icons/hicolor/scalable/apps/vela.svg"
# ProairetOS leaves out a program icon over 192 KB (ICON_BYTES in its programs.cjs).
test "$(stat -c %s "$stage/usr/share/icons/hicolor/scalable/apps/vela.svg")" -lt 190000 || { echo "The icon is too large for ProairetOS." >&2; exit 1; }
cp LICENSE "$stage/usr/share/doc/vela/copyright"
cp scripts/VELA_MODS_NOTICES.md scripts/fonts/OFL-EB-Garamond.txt "$stage/usr/share/doc/vela/" 2>/dev/null || true

mkdir -p "$stage/DEBIAN"
size=$(du -sk --exclude=DEBIAN "$stage" | cut -f1)
cat > "$stage/DEBIAN/control" <<CONTROL
Package: vela
Version: $version
Architecture: amd64
Maintainer: ProairetOS <proairetosapp@gmail.com>
Installed-Size: $size
Depends: libgtk-3-0t64 | libgtk-3-0, libasound2t64 | libasound2, libdbus-glib-1-2, libx11-xcb1
Provides: www-browser, gnome-www-browser
Section: web
Priority: optional
Homepage: https://github.com/boleydavid7-gif/Proairetos-Browser
Description: Vela, the ProairetOS web browser
 Vela is the web browser of ProairetOS: Zen Browser's engine (built on Mozilla
 Firefox) with Vela's window, new tab page, name and icons.
CONTROL
cat > "$stage/DEBIAN/postinst" <<'SH'
#!/bin/sh
set -e
if [ "$1" = configure ]; then
  update-alternatives --install /usr/bin/x-www-browser x-www-browser /usr/bin/vela 60
  update-alternatives --install /usr/bin/gnome-www-browser gnome-www-browser /usr/bin/vela 60
fi
SH
cat > "$stage/DEBIAN/prerm" <<'SH'
#!/bin/sh
set -e
if [ "$1" = remove ] || [ "$1" = deconfigure ]; then
  update-alternatives --remove x-www-browser /usr/bin/vela || true
  update-alternatives --remove gnome-www-browser /usr/bin/vela || true
fi
SH
chmod 755 "$stage/DEBIAN/postinst" "$stage/DEBIAN/prerm"
python3 scripts/vela-overlay.py check "$app"
# Every script that differs from the release still parses: one broken script takes a whole feature with it.
rm -rf "$work/original"; mkdir -p "$work/original"
tar -xJf "$tarball" -C "$work/original" zen/omni.ja zen/browser/omni.ja
python3 scripts/vela-overlay.py scripts "$work/original/zen" "$app"
rm -rf "$work/original"
deb="$out/vela_${own}_amd64.deb"
dpkg-deb --root-owner-group -Zxz --build "$stage" "$deb" >/dev/null
rm -rf "$stage"
echo "Made $deb"
