#!/bin/sh
# heavy.sh <command...>: one heavy command (full build, full suite) at a time for all tasks. The system frees the place
# when the command ends, also after a crash.
lock=$(cd "$(dirname "$0")" && pwd)/tmp/heavy.lock
if command -v lockf >/dev/null 2>&1; then exec lockf -k "$lock" "$@"; fi
if command -v flock >/dev/null 2>&1; then exec flock "$lock" "$@"; fi
exec "$@"
