#!/bin/sh
# sh test/tune.test.sh : settings are changed, remembered and put back; running sessions get the command; attached ones don't.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
fail() { echo "FAIL: $1"; exit 1; }
mkdir -p "$tmp/.claude-7/agents" "$tmp/.claude-8" "$tmp/bin"
s="$tmp/.claude-7/settings.json"
echo '{"theme":"dark","modelSettings":{"m-big":{"autoCompactWindow":1000000},"m-small":{"autoCompactWindow":150000},"m-none":{"effortLevel":"high"}}}' > "$s"; chmod 600 "$s"
echo '{"ultracode":false}' > "$tmp/.claude-8/settings.json"
export CLAUDE_SESSIONS_HOME="$tmp" CLAUDE_SESSIONS_PAUSE=0 PATH="$tmp/bin:$PATH"
run() { node "$here/bin/claude-sessions.mjs" "$@"; }
val() { node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1]));console.log(JSON.stringify(eval("s."+process.argv[2]))??"unset")' "$1" "$2"; }
same() { [ "$(val "$1" "$2")" = "$3" ] || fail "$2 is $(val "$1" "$2"), not $3"; }

cp "$s" "$tmp/before"; run tune claude7 --dry-run >/dev/null; cmp -s "$s" "$tmp/before" || fail "dry run wrote"
run tune claude7 --compact=50k >/dev/null 2>&1 && fail "window under 100k"
run tune claude7 --compakt=200k >/dev/null 2>&1 && fail "unknown option"
run tune claude-7 --ultracode=on --workflow-size=small >/dev/null || fail tune
same "$s" autoCompactWindow 220000; same "$s" 'modelSettings["m-big"].autoCompactWindow' 220000; same "$s" 'modelSettings["m-small"].autoCompactWindow' 150000
same "$s" 'modelSettings["m-none"].autoCompactWindow' unset; same "$s" ultracode true; same "$s" theme '"dark"'
ls -l "$s" | grep -q '^-rw-------' || fail "file mode changed"
# the second tune must not forget the first values; what others changed meanwhile must stay
run tune claude7 --compact=180000 >/dev/null; same "$s" autoCompactWindow 180000
node -e 'const f=process.argv[1],fs=require("fs"),s=JSON.parse(fs.readFileSync(f));s.theme="light";fs.writeFileSync(f,JSON.stringify(s))' "$s"
run tune claude7 --undo >/dev/null; same "$s" autoCompactWindow unset; same "$s" ultracode unset; same "$s" 'modelSettings["m-big"].autoCompactWindow' 1000000; same "$s" theme '"light"'
run tune claude7 --undo | grep -q 'nothing to undo' || fail "second undo"
run tune all >/dev/null; same "$s" autoCompactWindow 220000; same "$tmp/.claude-8/settings.json" autoCompactWindow 220000; same "$tmp/.claude-8/settings.json" ultracode false
echo '{broken' > "$tmp/.claude-8/settings.json"; run tune claude8 >/dev/null 2>&1 && fail "broken file must be an error"; [ "$(cat "$tmp/.claude-8/settings.json")" = '{broken' ] || fail "broken file changed"

# "auto" per model is lowered too; a linked settings.json stays a link and shares one memory; memory before settings
echo '{"modelSettings":{"m":{"autoCompactWindow":"auto"}}}' > "$tmp/.claude-8/settings.json"; run tune claude8 >/dev/null; same "$tmp/.claude-8/settings.json" 'modelSettings.m.autoCompactWindow' 220000
run tune claude8 --undo >/dev/null; same "$tmp/.claude-8/settings.json" 'modelSettings.m.autoCompactWindow' '"auto"'
mkdir -p "$tmp/dot" "$tmp/.claude-5" "$tmp/.claude-6" "$tmp/.claude-4"; echo '{"autoCompactWindow":900000}' > "$tmp/dot/s.json"; ln -s "$tmp/dot/s.json" "$tmp/.claude-5/settings.json"; ln -s "$tmp/dot/s.json" "$tmp/.claude-6/settings.json"
run tune all >/dev/null; [ -L "$tmp/.claude-5/settings.json" ] || fail "link replaced"; same "$tmp/dot/s.json" autoCompactWindow 220000; same "$tmp/.claude-4/settings.json" autoCompactWindow 220000
run tune claude6 --undo >/dev/null; same "$tmp/dot/s.json" autoCompactWindow 900000
run tune claude8 >/dev/null; : > "$(ls "$tmp"/.claude-sessions/tune/claude-8-*)"; run tune claude8 --compact=150k >/dev/null 2>&1 && fail "damaged memory must stop"; same "$tmp/.claude-8/settings.json" autoCompactWindow 220000
rm -r "$tmp/.claude-sessions/tune"

# a screen like the real one: an input line between two borders; it takes text, Enter and the two commands
cat > "$tmp/bin/screen" <<'X2'
#!/usr/bin/env node
const fs = require('fs'); const [, , a, id, , , , cmd, arg] = process.argv; const d = process.env.FAKE;
if (a === '-ls') { console.log('\t11.claude7-seo\t(Detached)\n\t12.claude7-main\t(Attached)\n\t13.claude70-x\t(Detached)\n\t14.claude7-deaf\t(Detached)\n\t15.claude7-asks\t(Detached)\n\t16.claude7-draft\t(Detached)\n\t17.claude7-old\t(Detached)'); process.exit(1); }
const f = `${d}/${id}`; const s = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f)) : { in: id.includes('draft') ? 'delete all' : '', log: id.includes('old') ? ['Ultracode on (this session only)'] : [] };
const b = '\0'.repeat(60);
if (cmd === 'hardcopy') { fs.writeFileSync(arg, Buffer.from(id.includes('asks') ? `${b}\no\xa0\n${b}\nRun rm -rf?\n${b}\no 1. Yes\n  2. No\n${b}\n` : [...s.log, b, `o\xa0${s.in}`, b, '  esc to interrupt'].join('\n'), 'latin1')); process.exit(0); }
fs.appendFileSync(`${d}/typed`, `${id} ${JSON.stringify(arg)}\n`);
if (arg === '\r') { s.log.push(`o ${s.in}`); if (id.includes('seo')) s.log.push(s.in.startsWith('/auto') ? `Auto-compact window for X set to ${s.in.split(' ')[1] / 1000}k tokens` : `Ultracode ${s.in.endsWith('off') ? 'off' : 'on'} (this session only)`); s.in = ''; } else if (arg[0] !== '\x1b') s.in += arg;
fs.writeFileSync(f, JSON.stringify(s));
X2
chmod +x "$tmp/bin/screen"; export FAKE="$tmp/fake"; mkdir "$FAKE"
out=$(run live claude7 --ultracode=on --effort-up) && fail "an unconfirmed session must give exit 1"
echo "$out" | grep -q 'claude7-seo | ultracode on, effort one level up sent' || fail "confirmed"
for x in deaf old; do echo "$out" | grep -q "claude7-$x | /effort ultracode sent, confirmation not seen" || fail "$x must not count as confirmed"; done
echo "$out" | grep -q 'claude7-main | skipped: attached' || fail "attached"; for x in asks draft; do echo "$out" | grep -q "claude7-$x | skipped: a question" || fail "$x must be skipped"; done
grep -Eq '^1[2356]' "$FAKE/typed" && fail "typed into the wrong session"
run live claude7 deaf --ultracode=off >/dev/null && fail "the typed command itself is no confirmation"
echo '{"modelSettings":{"m-big":{"autoCompactWindow":1000000}}}' > "$s"
run live claude7 seo --compact=220k --ultracode=off | grep -q "claude7-seo | compact window 220k, ultracode off" || fail "one role, two settings"
echo '{"modelSettings":{"m-big":{"autoCompactWindow":220000},"m-new":{"autoCompactWindow":220000}}}' > "$s" # what /autocompact saves
run tune claude7 --undo >/dev/null; same "$s" 'modelSettings["m-big"].autoCompactWindow' 1000000; same "$s" 'modelSettings["m-new"].autoCompactWindow' unset
# tune, then live, then a lower tune: the values before the FIRST of them come back
echo '{"modelSettings":{"m-small":{"autoCompactWindow":150000}}}' > "$s"; run tune claude7 >/dev/null; run live claude7 seo --compact=220k >/dev/null
node -e 'const f=process.argv[1],fs=require("fs"),s=JSON.parse(fs.readFileSync(f));s.modelSettings={"m-small":{autoCompactWindow:220000},"m-new":{autoCompactWindow:220000}};fs.writeFileSync(f,JSON.stringify(s))' "$s"
run tune claude7 --compact=180k >/dev/null; same "$s" 'modelSettings["m-new"].autoCompactWindow' 180000; run tune claude7 --undo >/dev/null
same "$s" 'modelSettings["m-small"].autoCompactWindow' 150000; same "$s" 'modelSettings["m-new"].autoCompactWindow' unset; same "$s" autoCompactWindow unset
ln -s "$tmp/nowhere" "$tmp/.claude-3"; run tune all --dry-run >/dev/null || fail "a dead account link stopped the others"
run live claude7 >/dev/null 2>&1 && fail "nothing to do must be an error"

# a user's own agent of the same name stays; the others arrive in every account
echo mine > "$tmp/.claude-7/agents/builder.md"; run install >/dev/null 2>&1 || fail install
[ "$(cat "$tmp/.claude-7/agents/builder.md")" = mine ] || fail "own agent replaced"
grep -q '^model: opus' "$tmp/.claude-7/agents/checker.md" && grep -q '^model: sonnet' "$tmp/.claude-8/agents/builder.md" || fail "agents"
[ -f "$tmp/.claude-8/skills/save-usage/SKILL.md" ] || fail "skill"
run version | grep -q "claude7 .*same (own agent: builder)" || fail "own agent named"
rm "$tmp/.claude-8/agents/lookup.md"; run version > "$tmp/v" && fail "missing agent must be seen"; grep -q 'agent lookup missing' "$tmp/v" || fail "named"
rm -r "$tmp/.claude-6/agents"; ln -s "$tmp/nowhere" "$tmp/.claude-6/agents"; run install 2>&1 | grep -q "claude6: NOT updated" || fail "broken account named"; [ -e "$tmp/.claude-8/agents/lookup.md" ] || fail "one broken account stopped the others"
echo "ok tune"
