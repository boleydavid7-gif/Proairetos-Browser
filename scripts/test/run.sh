#!/usr/bin/env bash
# Every test of Vela in the real browser: scripts/test/run.sh <folder of the patched release, e.g. /opt/vela>
# Each file starts browsers of its own with a profile, screen and runtime folder of its own. The stand-in for ProairetOS is
# put at /opt/Proairetos/proairetos, so this never runs on a computer that has the real one.
set -uo pipefail
app=$(realpath "${1:?the folder of the patched release}")
cd "$(dirname "$0")"
for tool in Xvfb xdotool import openbox dbus-daemon; do command -v "$tool" >/dev/null || { echo "Missing: $tool" >&2; exit 1; }; done
[ -w /opt/Proairetos ] || { mkdir -p /opt/Proairetos 2>/dev/null || sudo install -d -o "$(id -u)" /opt/Proairetos; }
logs=$(mktemp -d); trap 'rm -rf "$logs"' EXIT
# The window's tests in two halves, each with a browser of its own, so the whole run is shorter.
mapfile -t names < <(grep -oE 'def test_\w+' test_window.py | sed 's/def /Window./')
half=$(((${#names[@]} + 1) / 2))
runs=(test_upstream.py test_design.py test_integration.py test_handoff.py test_features.py test_sync.py test_sites.py "test_window.py ${names[*]:0:half}" "test_window.py ${names[*]:half}")
# Few at a time: more browsers than the processor holds slow each other down enough to change the results.
most=2; [ "$(nproc)" -ge 4 ] && most=3
failed=0
for at in "${!runs[@]}"; do
  while [ "$(jobs -rp | wc -l)" -ge "$most" ]; do wait -n; done
  read -ra words <<< "${runs[at]}"
  # The tests take the app's folder as their last word.
  ( if [ "${words[0]}" = test_upstream.py ]; then python3 test_upstream.py; else timeout 300 python3 -W ignore "${words[@]}" "$app"; fi > "$logs/$at" 2>&1; echo $? > "$logs/$at.status" ) &
done
wait
for at in "${!runs[@]}"; do
  file=${runs[at]%% *}
  if [ "$(cat "$logs/$at.status")" = 0 ]; then echo "$file: $(grep -E '^Ran ' "$logs/$at")"; else failed=1; echo "$file failed"; tail -60 "$logs/$at"; fi
done
exit $failed
