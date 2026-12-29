#!/usr/bin/env bash
# Every test of Vela in the real browser: scripts/test/run.sh <folder of the patched release, e.g. /opt/vela>
# Each file starts browsers of its own with a profile, screen and runtime folder of its own. The stand-in for ProairetOS is
# put at /opt/Proairetos/proairetos, so this never runs on a computer that has the real one.
set -uo pipefail
app=$(realpath "${1:?the folder of the patched release}")
cd "$(dirname "$0")"
for tool in Xvfb xdotool import openbox; do command -v "$tool" >/dev/null || { echo "Missing: $tool" >&2; exit 1; }; done
[ -w /opt/Proairetos ] || { mkdir -p /opt/Proairetos 2>/dev/null || sudo install -d -o "$(id -u)" /opt/Proairetos; }
logs=$(mktemp -d); trap 'rm -rf "$logs"' EXIT
files=(test_upstream.py test_integration.py test_sync.py); [ -f test_window.py ] && files+=(test_window.py)
failed=0
# Two at a time: more browsers than that slow each other down enough to change the results.
for file in "${files[@]}"; do
  while [ "$(jobs -rp | wc -l)" -ge 2 ]; do wait -n; done
  ( if [ "$file" = test_upstream.py ]; then python3 "$file"; else timeout 300 python3 -W ignore "$file" "$app"; fi > "$logs/$file" 2>&1; echo $? > "$logs/$file.status" ) &
done
wait
for file in "${files[@]}"; do
  if [ "$(cat "$logs/$file.status")" = 0 ]; then echo "$file: $(grep -E '^Ran ' "$logs/$file")"; else failed=1; echo "$file failed"; tail -60 "$logs/$file"; fi
done
exit $failed
