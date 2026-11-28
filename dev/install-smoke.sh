#!/bin/sh
# Installs the skill the way gh skill does (files 0644) into a read-only copy, then starts two first runs at
# once against an empty dependency cache. Both must succeed and leave exactly one finished install.
# Then doctor must pass bun, ffmpeg and chromium (the Fish checks need a key and network; they may FAIL).
# Usage: sh dev/install-smoke.sh   (CHROMIUM=1 also installs the Chromium headless shell from the cache first)
set -eu
repo=$(cd "$(dirname "$0")/.." && pwd)
t=$(mktemp -d)
trap 'chmod -R u+w "$t"; rm -rf "$t"' EXIT
export KINESIS_DEPS="$t/deps"

mkdir "$t/kinesis"
(cd "$repo/skills/kinesis" && tar -cf - --exclude=node_modules .) | (cd "$t/kinesis" && tar -xf -)
find "$t/kinesis" -type f -exec chmod 0644 {} +
chmod -R a-w "$t/kinesis"
cli="$t/kinesis/scripts/kinesis"

sh "$cli" help >"$t/a.log" 2>&1 & a=$!
sh "$cli" help >"$t/b.log" 2>&1 & b=$!
ra=0; wait $a || ra=$?
rb=0; wait $b || rb=$?
echo "== run A exit $ra"; cat "$t/a.log"
echo "== run B exit $rb"; cat "$t/b.log"
[ "$ra" = 0 ] && [ "$rb" = 0 ] || { echo 'FAIL concurrent first runs'; exit 1; }

entries=$(ls -A "$KINESIS_DEPS")
echo "== deps cache: $entries"
[ "$(echo "$entries" | wc -l)" = 1 ] && [ -f "$KINESIS_DEPS/$entries/.kinesis-install-key" ] || { echo 'FAIL expected exactly one finished install'; exit 1; }

# The read-only copy's runtime files are 0444; init must leave writable copies so a second init can refresh them.
for n in 1 2; do sh "$cli" init "$t/w/work" >"$t/init.log" 2>&1 || { cat "$t/init.log"; echo "FAIL init run $n"; exit 1; }; done
[ -w "$t/w/work/runtime/base.css" ] || { echo 'FAIL runtime copy is not writable'; exit 1; }
echo '== init twice on a read-only install: ok'

if [ "${CHROMIUM:-}" = 1 ]; then (cd "$KINESIS_DEPS/$entries" && bunx playwright install --with-deps chromium-headless-shell); fi
out=$(sh "$cli" doctor 2>&1) || true
echo "== doctor"; echo "$out"
if echo "$out" | grep -E '^FAIL (bun|ffmpeg|ffprobe|chromium)'; then echo 'FAIL doctor'; exit 1; fi
echo 'ok install smoke'
