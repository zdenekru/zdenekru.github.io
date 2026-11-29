#!/usr/bin/env bash
#
# Run the Artillery Duel logic tests in headless Chromium/Chrome.
#
# Usage: bash tools/game-test.sh

set -euo pipefail
cd "$(dirname "$0")/.."

PORT="${PORT:-8765}"
URL="http://127.0.0.1:$PORT/games/artillery-duel/tests/"

BROWSER="$(command -v chromium || command -v chromium-browser || command -v google-chrome || command -v google-chrome-stable || true)"
if [[ -z "$BROWSER" ]]; then
  echo "Chromium/Chrome not found. Run tools/game-serve.sh and open $URL in any browser instead."
  exit 2
fi

python3 -m http.server "$PORT" --bind 127.0.0.1 >/dev/null 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT
sleep 0.8

PROFILE="$(mktemp -d)"
trap 'kill $SERVER 2>/dev/null || true; rm -rf "$PROFILE"' EXIT

DOM="$(timeout 600 "$BROWSER" --headless=new --disable-gpu --no-first-run --user-data-dir="$PROFILE" \
  --virtual-time-budget=600000 --dump-dom "$URL" 2>/dev/null)"

echo "$DOM" | python3 -c '
import sys, html, re
d = sys.stdin.read()
m = re.search(r"<pre id=\"out\"[^>]*>(.*?)</pre>", d, re.S)
print(html.unescape(m.group(1)) if m else "Could not read test output.")
'

echo "$DOM" | grep -q "TESTS PASSED"
