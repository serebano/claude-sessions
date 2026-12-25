#!/bin/sh
# sh test/claude-sessions.test.sh : install, version, resume-all with a fake home, claude and screen.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT; tmp=$(cd "$tmp" && pwd -P)
fail() { echo "FAIL: $1"; exit 1; }
ws="$tmp/ws"; mkdir -p "$ws/.coordination/sessions/paused" "$tmp/bin" "$tmp/.claude" "$tmp/.claude-0/skills/resume-session" "$tmp/.claude-7"
echo old > "$tmp/.claude-0/skills/resume-session/SKILL.md"
echo '{"theme":"dark"}' > "$tmp/.claude-7/settings.json"
printf '{"oauthAccount":{"accountUuid":"x"},"projects":{"%s":{"hasTrustDialogAccepted":true}}}' "$ws" > "$tmp/.claude-7/.claude.json"
printf '| 1 | claude0-main | m | . | . | `/resume-session claude0-main` |\n| 2 | claude0-billing | b | . | . | `/resume-session claude0-billing` |\n| 3 | claude0-mini | t | . | . | `/resume-session claude0-miniapp` |\n' > "$ws/.coordination/sessions/paused/claude0.md"
cat > "$tmp/bin/screen" <<X
#!/bin/sh
[ "\$1" = -ls ] && { cat "$tmp/ls" 2>/dev/null; exit 0; }
printf '%s\n' "\$@" "ENV=\${CLAUDE_CONFIG_DIR:-} ID=\${CLAUDE_CODE_SESSION_ID:-none}" ---- >> "$tmp/calls"; printf '1.%s\t(Detached)\n' "\$2" >> "$tmp/ls"
X
chmod +x "$tmp/bin/screen"
export CLAUDE_SESSIONS_HOME="$tmp" CLAUDE_SESSIONS_ROOT="$ws" CLAUDE_SESSIONS_PAUSE=0 PATH="$tmp/bin:$PATH" CLAUDE_CODE_SESSION_ID=parent
run() { CLAUDE_CONFIG_DIR="$tmp/.claude-7" node "$here/bin/claude-sessions.mjs" "$@"; }

run version >/dev/null 2>&1 && fail "version must exit 1 before install"
run install >/dev/null || fail install
run version | grep -q "All 3 accounts have $(cat "$here/VERSION")" || fail "all accounts the same"
[ -f "$tmp"/.claude-sessions/replaced/*/claude0/resume-session/SKILL.md ] || fail "old skill must be kept"
grep -q skipDangerous "$tmp/.claude-7/settings.json" && fail "bypass must stay off by default"
run resume-all claude-0 --dry-run | grep -q 'claude7-billing | would start' || fail dry-run
[ -f "$tmp/calls" ] && fail "dry run must start nothing"
run resume-all claude0 billing >/dev/null || fail "start one"
grep -q -- --remote-control "$tmp/calls" || fail "remote control"
grep -q dangerously "$tmp/calls" && fail "bypass without the user's choice"
grep -q "ENV=$tmp/.claude-7 ID=none" "$tmp/calls" || fail "own identity leaked"
run install --bypass-permissions >/dev/null; rm "$tmp/calls"
out=$(run resume-all claude0) || fail "start all"
echo "$out" | grep -q 'claude0-mini | claude7-mini | started' || fail "name from the list"
grep -q 'resume-session skill for claude0-miniapp' "$tmp/calls" || fail "handoff from the list"
grep -q dangerously "$tmp/calls" || fail "saved bypass choice"
grep -q 'claude7-main$' "$tmp/calls" && fail "main must not be started"
grep -q '"theme": "dark"' "$tmp/.claude-7/settings.json" || fail "other settings must stay"
run resume-all claude0 nobody >/dev/null 2>&1 && fail "unknown role"
run resume-all claude7 >/dev/null 2>&1 && fail "same account"
rm "$ws/.coordination/sessions/paused/claude0.md"; slug=$(echo "$ws" | sed 's/[^A-Za-z0-9]/-/g'); mkdir -p "$tmp/.claude-0/projects/$slug"
echo '{"type":"custom-title","customTitle":"claude0-seo","sessionId":"x"}' > "$tmp/.claude-0/projects/$slug/a.jsonl"
run resume-all claude0 --dry-run | grep -q 'claude7-seo | would start' || fail "list from transcripts"
rm "$tmp/.claude-7/skills/list-sessions"; run version >/dev/null && fail "difference must be seen"
[ "$(sed -n 's/.*"version": "\(.*\)".*/\1/p' "$here/.claude-plugin/plugin.json")" = "$(cat "$here/VERSION")" ] || fail "plugin.json and VERSION differ"
echo "ok claude-sessions"
