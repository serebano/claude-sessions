#!/bin/sh
# sh test/codex.test.sh : the Codex commands with a fake codex program, and "resume-all here" with a fake claude.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT; tmp=$(cd "$tmp" && pwd -P)
fail() { echo "FAIL: $1"; exit 1; }
mkdir -p "$tmp/bin" "$tmp/.claude" "$tmp/.codex" "$tmp/ws/.coordination"
echo 'Project rule seven.' > "$tmp/ws/.coordination/codex-rules.md"
cat > "$tmp/bin/codex" <<'X'
#!/usr/bin/env node
const a = process.argv.slice(2);
if (a[0] === '--version') { console.log('codex-cli 9.9.9'); process.exit(0); }
if (a[0] === 'login') process.exit(0);
const fs = require('node:fs'); const { execSync } = require('node:child_process');
const out = (d) => process.stdout.write(JSON.stringify(d) + '\n'); let cwd;
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const d = JSON.parse(l); const ok = (result) => out({ id: d.id, result });
  if (d.error) { fs.writeFileSync(cwd + '/refused', d.error.message); return; }
  if (d.method === 'account/rateLimits/read') ok({ rateLimits: { primary: { usedPercent: 72, windowDurationMins: 10080, resetsAt: 1893456000 }, secondary: null } });
  else if (/^thread\/(start|resume)$/.test(d.method)) { cwd = d.params.cwd; ok({ thread: { id: d.params.threadId ? d.params.threadId + '+' : 'T1' }, model: 'm' }); }
  else if (d.method === 'turn/start') {
    ok({}); const text = d.params.input[0].text;
    if (/SLOW/.test(text)) return;
    out({ id: 900, method: 'item/commandExecution/requestApproval', params: {} });
    let env = Object.keys(process.env).filter((k) => /SECRET|TOKEN|CLAUDE/.test(k)).join();
    let wall = 'open'; try { fs.readFileSync(process.env.PROBE); } catch { wall = 'closed'; }
    fs.writeFileSync(cwd + '/new.txt', text); execSync('git add new.txt && git -c user.name=t -c user.email=t@localhost commit -qm piece', { cwd });
    setTimeout(() => { out({ method: 'item/completed', params: { item: { type: 'agentMessage', text: `ANSWER env[${env}] home ${wall}` } } }); out({ method: 'turn/completed', params: { turn: { status: 'completed' } } }); }, 200);
  } else if (d.id !== undefined) ok({});
});
X
chmod +x "$tmp/bin/codex"
git init -q "$tmp/repo"; echo one > "$tmp/repo/a"; git -C "$tmp/repo" add a; git -C "$tmp/repo" -c user.name=t -c user.email=t@localhost commit -qm one
echo private > "$tmp/private"; echo 'Do the thing.' > "$tmp/brief.md"; echo 'SLOW one.' > "$tmp/slow.md"
export CLAUDE_SESSIONS_HOME="$tmp" CLAUDE_SESSIONS_ROOT="$tmp/ws" PATH="$tmp/bin:$PATH" PROBE="$tmp/private" MY_SECRET=x GH_TOKEN=y; unset CODEX_HOME CLAUDE_CONFIG_DIR || true
cs() { node "$here/bin/claude-sessions.mjs" "$@"; }

cs codex check > "$tmp/o"; grep -q '72 % used of the week' "$tmp/o" && grep -q 'up to 2' "$tmp/o" || fail check
cs codex start t1 --copy a --file "$tmp/brief.md" >/dev/null 2>&1 && fail "no copy yet"
cs codex copy a --repo "$tmp/repo" >/dev/null || fail copy
[ "$(git -C "$tmp/.claude-sessions/codex/copies/a" remote get-url --push origin)" = no-push ] || fail "a copy must not push"
cs codex start t1 --copy a --file "$tmp/brief.md" --owner old --dry-run | grep -q 'Project rule seven' || fail "project rules in the brief"
cs codex status | grep -q 'No Codex tasks' || fail "dry run must start nothing"
cs codex start t1 --copy a --file "$tmp/brief.md" --owner old >/dev/null || fail start
cs codex wait t1 | grep -q 't1: done' || fail wait
cs codex answer t1 > "$tmp/o" || fail answer
grep -q 'ANSWER env\[\]' "$tmp/o" || fail "keys of the environment reached Codex"
grep -q piece "$tmp/o" && grep -q 'git fetch' "$tmp/o" || fail "commits in the answer"
[ -x /usr/bin/sandbox-exec ] && { grep -q 'home closed' "$tmp/o" || fail "the wall is open"; }
cs codex answer t1 | grep -q refused || fail "a request for permission must get a no"
cs codex take t1 --owner new >/dev/null; cs codex status | grep -q '| new |' || fail take
cs codex copy a --repo "$tmp/repo" >/dev/null 2>&1 && fail "a copy with open changes must be left alone"
rm "$tmp/.claude-sessions/codex/copies/a/refused"; cs codex copy a --repo "$tmp/repo" >/dev/null || fail "copy again"
cs codex start t2 --copy a --continue t1 --file "$tmp/slow.md" >/dev/null || fail continue
cs codex start t3 --copy a --file "$tmp/brief.md" >/dev/null 2>&1 && fail "one task, one copy"
for i in 1 2 3 4 5 6 7 8 9 10; do grep -q 'T1+' "$tmp/.claude-sessions/codex/tasks/t2/state.json" && break; sleep 0.3; done
grep -q 'T1+' "$tmp/.claude-sessions/codex/tasks/t2/state.json" || fail "must go on in the same thread"
cs codex stop t2 >/dev/null; cs codex wait t2 | grep -q 't2: stopped' || fail stop

# the same folder, another sign-in
cat > "$tmp/bin/claude" <<X
#!/bin/sh
[ "\$1" = agents ] && { echo '[{"id":"aa","name":"Shop - UI","kind":"background","cwd":"$tmp/ws","state":"working","pid":1},{"id":"bb","name":"Shop - old","kind":"background","cwd":"$tmp/ws","state":"done"},{"sessionId":"cc","name":"main","kind":"interactive","cwd":"$tmp/ws"}]'; exit 0; }
printf '%s|' "\$@" >> "$tmp/calls"; echo >> "$tmp/calls"
X
chmod +x "$tmp/bin/claude"
cs resume-all here --dry-run | grep -q 'Shop - UI (~/ws) | would start again' || fail "here, dry run"
[ -f "$tmp/calls" ] && fail "dry run must call nothing"
cs resume-all here --codex > "$tmp/o"; grep -q 'type /login' "$tmp/o" && grep -q 'work-with-codex' "$tmp/o" || fail "here"
[ "$(cat "$tmp/calls")" = 'respawn|aa|' ] || fail "only the live session starts again"
cs resume-all here --fresh 'Shop - UI' >/dev/null; grep -q '^stop|aa|' "$tmp/calls" && grep -q '^--bg|--name|Shop - UI|' "$tmp/calls" || fail fresh
cs install --codex >/dev/null; cs resume-all here --dry-run | grep -q 'Codex ON' || fail "saved choice"
[ -f "$tmp/.claude/skills/work-with-codex/SKILL.md" ] || fail "skill installed"
echo "ok codex"
