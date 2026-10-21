#!/bin/sh
# Creates a temp workspace, runs pause/resume, asserts the State line.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
ws=$(mktemp -d)
trap 'rm -rf "$ws"' EXIT
mkdir -p "$ws/.coordination/handoffs/live"
f="$ws/.coordination/handoffs/live/claude-1.md"
printf '# Handoff - claude-1\nUpdated: x\nState: ACTIVE\n\n## T1 - Sonnet - demo\n' > "$f"

fail() { echo "FAIL: $1" >&2; exit 1; }

export CLAUDE_SESSIONS_ROOT="$ws"
CLAUDE_USAGE_PERCENT=95 CLAUDE_USAGE_REASON=5h CLAUDE_USAGE_RESUMES_AT="2026-01-01T12:00Z" \
  sh "$here/bin/handoff-state.sh" claude-1 pause
grep -q '^State: PAUSED (usage 95% 5h, resumes 2026-01-01T12:00Z) since ' "$f" || fail "pause state"
grep -q '/resume-session claude-1' "$f" || fail "pause hint"
grep -q '^## T1' "$f" || fail "body preserved"

sh "$here/bin/handoff-state.sh" claude-1 resume
grep -q '^State: ACTIVE (resumed ' "$f" || fail "resume state"

# special characters must not break sed
CLAUDE_USAGE_REASON='a&b|c' sh "$here/bin/handoff-state.sh" claude-1 pause
grep -q 'a&b|c' "$f" || fail "special chars"

# unknown session is a no-op; bad action fails
sh "$here/bin/handoff-state.sh" nobody pause
sh "$here/bin/handoff-state.sh" claude-1 bogus 2>/dev/null && fail "bad action accepted"

[ "$(grep -c usage-monitor "$ws/.coordination/sessions/log.md")" -eq 3 ] || fail "log lines"
echo "ok"
