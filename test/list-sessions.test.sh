#!/bin/sh
# sh test/list-sessions.test.sh : list-sessions.mjs prints a paused list and accepts claude3/claude-3.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/.coordination/sessions/paused" "$tmp/.coordination/handoffs/live"
printf '# list\n| 1 | claude3 | main | PAUSED | .coordination/handoffs/live/claude3.md | `/resume-session claude3` |\n' > "$tmp/.coordination/sessions/paused/claude3.md"
printf -- '- State: PAUSED\n- Updated: 2026-01-01T00:00Z\n' > "$tmp/.coordination/handoffs/live/claude3.md"
out=$(CLAUDE_SESSIONS_ROOT="$tmp" node "$here/bin/list-sessions.mjs" claude-3)
echo "$out" | grep -q '/resume-session claude3' || { echo "FAIL: table missing"; exit 1; }
echo "$out" | grep -q 'State: PAUSED' || { echo "FAIL: freshness line missing"; exit 1; }
if CLAUDE_SESSIONS_ROOT="$tmp" node "$here/bin/list-sessions.mjs" nobody >/dev/null 2>&1; then echo "FAIL: unknown account should exit 1"; exit 1; fi
# installed outside the workspace: found from the current folder, or from the saved workspace
mkdir -p "$tmp/kit/versions/1/bin" "$tmp/home/.claude-sessions" "$tmp/else"; cp "$here/bin/list-sessions.mjs" "$here/bin/session-folders.mjs" "$tmp/kit/versions/1/bin/"
printf '{"workspace":"%s"}' "$tmp" > "$tmp/home/.claude-sessions/config.json"
inst="$tmp/kit/versions/1/bin/list-sessions.mjs"; unset CLAUDE_SESSIONS_ROOT
(cd "$tmp/.coordination" && node "$inst" claude3) | grep -q '/resume-session claude3' || { echo "FAIL: not found from the workspace"; exit 1; }
(cd / && CLAUDE_SESSIONS_HOME="$tmp/home" node "$inst" claude3) | grep -q '/resume-session claude3' || { echo "FAIL: saved workspace not used"; exit 1; }
echo "ok list-sessions"
