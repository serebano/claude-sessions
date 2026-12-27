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
printf '%s\n' "\$@" "PWD=\$(pwd -P) ROOT=\${CLAUDE_SESSIONS_ROOT:-}" "ENV=\${CLAUDE_CONFIG_DIR:-} ID=\${CLAUDE_CODE_SESSION_ID:-none}" ---- >> "$tmp/calls"; printf '1.%s\t(Detached)\n' "\$2" >> "$tmp/ls"
X
chmod +x "$tmp/bin/screen"
export CLAUDE_SESSIONS_HOME="$tmp" CLAUDE_SESSIONS_ROOT="$ws" CLAUDE_SESSIONS_PAUSE=0 PATH="$tmp/bin:$PATH" CLAUDE_CODE_SESSION_ID=parent
run() { CLAUDE_CONFIG_DIR="$tmp/.claude-7" node "$here/bin/claude-sessions.mjs" "$@"; }

run version >/dev/null 2>&1 && fail "version must exit 1 before install"
run install >/dev/null || fail install
run version | grep -q "All 3 accounts have $(cat "$here/VERSION")" || fail "all accounts the same"
[ -f "$tmp"/.claude-sessions/replaced/*/claude0/resume-session/SKILL.md ] || fail "old skill must be kept"
grep -q skipDangerous "$tmp/.claude-7/settings.json" && fail "bypass must stay off by default"
run resume-all claude-0 --dry-run | grep -q "claude7-billing (~/ws) | would start" || fail dry-run
[ -f "$tmp/calls" ] && fail "dry run must start nothing"
run resume-all claude0 billing >/dev/null || fail "start one"
grep -q -- --remote-control "$tmp/calls" || fail "remote control"
grep -q dangerously "$tmp/calls" && fail "bypass without the user's choice"
grep -q "ENV=$tmp/.claude-7 ID=none" "$tmp/calls" || fail "own identity leaked"
run install --bypass-permissions >/dev/null; rm "$tmp/calls"
out=$(run resume-all claude0) || fail "start all"
echo "$out" | grep -q "claude0-mini (folder unknown) | claude7-mini (~/ws) | started" || fail "name from the list"
grep -q 'resume-session skill for claude0-miniapp' "$tmp/calls" || fail "handoff from the list"
grep -q dangerously "$tmp/calls" || fail "saved bypass choice"
grep -q 'claude7-main$' "$tmp/calls" && fail "main must not be started"
grep -q '"theme": "dark"' "$tmp/.claude-7/settings.json" || fail "other settings must stay"
run resume-all claude0 nobody >/dev/null 2>&1 && fail "unknown role"
run resume-all claude7 >/dev/null 2>&1 && fail "same account"
rm "$ws/.coordination/sessions/paused/claude0.md"; slug=$(echo "$ws" | sed 's/[^A-Za-z0-9]/-/g'); mkdir -p "$tmp/.claude-0/projects/$slug"
echo '{"type":"custom-title","customTitle":"claude0-seo","sessionId":"x"}' > "$tmp/.claude-0/projects/$slug/a.jsonl"
run resume-all claude0 --dry-run | grep -q "claude7-seo (~/ws) | would start" || fail "list from transcripts"
# a session that ran in another folder starts there again, and its messages are found from the workspace
other="$tmp/other_repo"; mkdir -p "$other"; oslug=$(echo "$other" | sed 's/[^A-Za-z0-9]/-/g'); mkdir -p "$tmp/.claude-0/projects/$oslug"
printf '{"type":"custom-title","customTitle":"claude0-tools","sessionId":"y"}\n{"type":"user","cwd":"%s/sub","message":{"content":"x"}}\n{"type":"user","timestamp":"2026-01-01T00:00:00Z","cwd":"%s","message":{"role":"user","content":"hello tools"}}\n' "$other" "$other" > "$tmp/.claude-0/projects/$oslug/b.jsonl"
run resume-all claude0 tools >/dev/null 2>&1 && fail "untrusted folder must not start"
run resume-all claude0 --dry-run 2>&1 | grep -q 'claude7-seo.*would start' || fail "one untrusted folder must not stop the others"
printf '{"oauthAccount":{"accountUuid":"x"},"projects":{"%s":{"hasTrustDialogAccepted":true},"%s":{"hasTrustDialogAccepted":true}}}' "$ws" "$other" > "$tmp/.claude-7/.claude.json"
printf '| 1 | claude0-tools | t | . | . | `/resume-session claude0-tools` |\n' > "$ws/.coordination/sessions/paused/claude0.md"
rm "$tmp/calls"; run resume-all claude0 tools | grep -q "claude0-tools (~/other_repo) | claude7-tools (~/other_repo) | started" || fail "folder in the table"
grep -q "PWD=$other ROOT=$ws" "$tmp/calls" || fail "session must start in its own folder"
HOME="$tmp" node "$here/skills/resume-session/asks.mjs" claude0-tools > "$tmp/asks"; grep -q 'hello tools' "$tmp/asks" && grep -q 'claude0-tools (.*other_repo)' "$tmp/asks" || fail "asks from another folder"
HOME="$tmp" node "$here/skills/resume-session/asks.mjs" claude0-nobody >/dev/null 2>&1 && fail "asks must say when nothing is found"
run resume-all claude0 nobody 2>&1 | grep -q 'tools (~/other_repo)' || fail "known roles with folder"
run_list() { node "$here/bin/list-sessions.mjs" "$@"; }
run_list claude0 | grep -q '| claude0-tools (~/other_repo) |' || fail "list with folder"
mv "$ws/.coordination/sessions/paused/claude0.md" "$tmp/keep.md"; run_list claude-0 | grep -q '| claude0-tools (~/other_repo) |' || fail "list from transcripts with folder"
mv "$tmp/keep.md" "$ws/.coordination/sessions/paused/claude0.md"; mkdir -p "$ws/.coordination/handoffs/live"; echo 'State: ACTIVE' > "$ws/.coordination/handoffs/live/claude0-tools.md"
run_list --handoffs | grep -q 'claude0-tools (~/other_repo) .*State: ACTIVE' || fail "handoffs with folder"
printf '| 1 | claude0-tools | t | `/resume-session claude0-toolbox` |\n| 2 | claude0-tools | no command |\n' > "$ws/.coordination/sessions/paused/claude0.md"
echo 'State: ACTIVE' > "$ws/.coordination/handoffs/live/claude0-toolbox.md"; echo 'State: ACTIVE' > "$ws/.coordination/handoffs/live/codex-x.md"
id=01234567-89ab-cdef-0123-456789abcdef; mkdir -p "$tmp/.codex/sessions/2026"; echo "{\"id\":\"$id\",\"thread_name\":\"codex-x\"}" > "$tmp/.codex/session_index.jsonl"; echo "{\"payload\":{\"cwd\":\"$other\"}}" > "$tmp/.codex/sessions/2026/rollout-$id.jsonl"
printf "State: PAUSED\nFolder: /far/away\n" > "$ws/.coordination/handoffs/live/claude0-gone.md"
run_list --handoffs > "$tmp/h"; grep -q "claude0-gone (/far/away)" "$tmp/h" || fail "folder from the handoff"; grep -q 'claude0-toolbox (~/other_repo)' "$tmp/h" && grep -q 'codex-x (~/other_repo)' "$tmp/h" || fail "handoff under another name, codex"
[ "$(run_list claude0 | grep -c 'claude0-tools (~/other_repo)')" = 2 ] || fail "row without a command"
printf '| 1 | claude0-tools (~/other_repo) | t | . | . | `/resume-session claude0-tools` |\n' > "$ws/.coordination/sessions/paused/claude0.md"
[ "$(run_list claude0 | grep -o other_repo | wc -l | tr -d ' ')" = 1 ] || fail "folder written twice"
rm -r "$other"; run resume-all claude0 --dry-run | grep -q "claude0-tools (~/other_repo) | claude7-tools (~/ws) | would start (the old folder is gone)" || fail "folder gone"
rm "$tmp/.claude-7/skills/list-sessions"; run version >/dev/null && fail "difference must be seen"
[ "$(sed -n 's/.*"version": "\(.*\)".*/\1/p' "$here/.claude-plugin/plugin.json")" = "$(cat "$here/VERSION")" ] || fail "plugin.json and VERSION differ"
(cd "$here" && unset CLAUDE_SESSIONS_ROOT && run install >/dev/null 2>&1) || true; grep -q "\"workspace\": \"$ws\"" "$tmp/.claude-sessions/config.json" || fail "installing from the clone must keep the workspace"
echo "ok claude-sessions"
