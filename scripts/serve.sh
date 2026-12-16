#!/usr/bin/env bash
# Build and serve ROMS in a detached tmux session so it outlives the shell.
#
#   ./scripts/serve.sh            # build, (re)start, verify
#   ./scripts/serve.sh --no-build # restart only, for a server-side change
#
# PORT defaults to 12000, which is what the work host proxies.

cd "$(dirname "$0")/.." || exit 1

PORT="${PORT:-12000}"
SESSION="${ROMS_SESSION:-roms}"

if [ "$1" != "--no-build" ]; then
  npm run build || exit 1
fi

tmux kill-session -t "$SESSION" 2>/dev/null
tmux new-session -d -s "$SESSION" \
  "cd $(pwd) && PORT=$PORT exec node apps/server/src/index.ts >> /tmp/roms.log 2>&1"

for _ in 1 2 3 4 5 6 7 8 9 10; do
  sleep 1
  if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/"; then
    echo "ROMS serving on http://127.0.0.1:$PORT (tmux session: $SESSION, log: /tmp/roms.log)"
    exit 0
  fi
done

echo "ROMS did not come up; last lines of /tmp/roms.log:" >&2
tail -20 /tmp/roms.log >&2
exit 1
