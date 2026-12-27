#!/bin/sh
# sh test/report.test.sh : report.mjs counts the ledger, compares with the saved report and judges the pace.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
export HOME="$tmp/home" CLAUDE_SESSIONS_HOME="$tmp/home" CLAUDE_SESSIONS_ROOT="$tmp/ws"
unset CLAUDE_CONFIG_DIR
led="$tmp/ws/.coordination/ledger"; acc="$tmp/home/.claude-2"
mkdir -p "$led" "$acc/skills/claude-usage/bin"
run() { node "$here/bin/report.mjs" --config-dir="$acc" "$@"; }
fail() { echo "FAIL: $1"; exit 1; }
has() { echo "$out" | grep -qF -- "$1" || { echo "$out"; fail "missing: $1"; }; }
json() { echo "$out" | node -e "const r=JSON.parse(require('fs').readFileSync(0,'utf8')); if(!($1)){console.error(JSON.stringify(r));process.exit(1)}" || fail "json: $1"; }
# one saved snapshot: hours ago, delivered, week usage, account
past() { node -e 'const [h,ok,week,account]=process.argv.slice(1); console.log(JSON.stringify({t:new Date(Date.now()-h*36e5).toISOString(),n:8,ok:+ok,week:+week,account,areas:{web:[0,2],app:[2,2]},done:[]}))' "$@"; }

# no ledger: two lines, the example to start from, exit 1
if out=$(run); then fail "no ledger should exit 1"; fi
[ "$(echo "$out" | wc -l | tr -d ' ')" = 2 ] || fail "first run should print two lines"
has "$led/ledger.json"; has "templates/ledger.example.json"
# the shipped example is a valid ledger
cp "$here/templates/ledger.example.json" "$led/ledger.json"
out=$(run --json 2>"$tmp/err"); json 'r.n===5 && r.ok===2 && r.week===null'
[ ! -s "$tmp/err" ] || fail "example warns"
out=$(run); has '**not known**'; has 'no saved report yet'; has 'too little data'
[ ! -e "$led/history.jsonl" ] || fail "saved without --save"

printf 'import fs from "node:fs"; console.log("session 12%% (3h) · week "+fs.readFileSync(process.argv[4]+"/week","utf8").trim()+"%% (2d)")\n' > "$acc/skills/claude-usage/bin/claude-usage.mjs"
echo 30 > "$acc/week"
cat > "$led/ledger.json" <<'J'
[{"id":"w1","area":"web","state":"IN_WORK"},{"id":"w2","area":"web","state":"LIVE"},{"id":"w3","area":"web","state":"NOT_STARTED"},
 {"id":"a1","area":"app","state":"LIVE"},{"id":"a2","area":"app","state":"DONE"},
 {"id":"m1","area":"mid","state":"LIVE"},{"id":"m2","area":"mid","state":"LIVE"},{"id":"m3","area":"mid","state":"LIVE_PART"},
 {"id":"x1","area":"web","state":"LIVE"}]
J
cat > "$led/closed.txt" <<'C'
# comment
w1 | DONE | proof | s | 2026-01-01T00:00Z
w1 | SOMETHING_ELSE | proof | s | 2026-01-01T01:00Z
w2 | IN_WORK | reopened | s | 2026-01-01T00:00Z
w2 | LIVE | proof | s | 2026-01-01T02:00Z
x1 | WITHDRAWN | not wanted | s | 2026-01-01T00:00Z
NEW | n1 | web | a new ask | DONE | proof | s | 2026-01-01T00:00Z
zz9 | DONE | proof | s | 2026-01-01T00:00Z
w3 DONE without pipes
w3 | DONE |  | s | 2026-01-01T00:00Z
C
# web 2/4 (w2, n1), app 2/2, mid 2/3 = 6/9
out=$(run --json 2>"$tmp/err")
json 'r.n===9 && r.ok===6 && r.week===30 && r.areas.web+""==="2,4" && r.areas.app+""==="2,2" && r.areas.mid+""==="2,3"'
grep -q 'line 8 has an unknown id "zz9"' "$tmp/err" || fail "unknown id not warned"
grep -q 'line 9 is malformed' "$tmp/err" || fail "malformed line not warned"
grep -q 'line 10 is malformed' "$tmp/err" || fail "line without proof not warned"
[ "$(wc -l < "$tmp/err" | tr -d ' ')" = 3 ] || fail "unexpected warnings"

# against a saved report: marks, colours, order; and the pace says yes
past 2 2 20 .claude-2 > "$led/history.jsonl"
out=$(run 2>/dev/null)
has '| 🎯 **Project** | **66.7 %** | 🟨🟨🟨🟨🟨🟨🟨⬜⬜⬜ | 🔺 +41.7 |'
has '| ⚡ **Usage (week)** | **30 %** | 🟦🟦🟦⬜⬜⬜⬜⬜⬜⬜ | 🔺 +10 |'
has '| ✅ **Delivered** | **6 / 9** | 3 left | 🔺 +4 |'
has '| app | 🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩 | **100** | 2/2 | ➖ |'
has '| mid | 🟨🟨🟨🟨🟨🟨🟨⬜⬜⬜ | **66** | 2/3 | new |'
has '| web | 🟥🟥🟥🟥🟥⬜⬜⬜⬜⬜ | **50** | 2/4 | 🔺 +50.0 |'
[ "$(echo "$out" | grep -E '^\| (app|mid|web) ' | cut -d' ' -f2 | tr '\n' ' ')" = "app mid web " ] || fail "areas not sorted by %"
has '2.0 delivered per hour since'; has 'ready before the usage is gone (rest ~1.5 h, usage ~14.0 h)'
# usage burns fast: no
past 2 5 2 .claude-2 > "$led/history.jsonl"; echo 96 > "$acc/week"
out=$(run --json 2>/dev/null); json 'r.pace.ready===false && r.pace.hoursToDone>5.9 && r.pace.hoursOfUsage<0.1'
# usage went down = new week: older snapshots do not count
{ past 9 0 40 .claude-2; past 5 1 90 .claude-2; past 3 4 5 .claude-2; } > "$led/history.jsonl"; echo 25 > "$acc/week"
out=$(run --json 2>/dev/null); json 'Math.abs(r.pace.perHour-2/3)<0.01 && Math.abs(r.pace.hoursOfUsage-11.25)<0.05'
past 3 4 90 .claude-2 > "$led/history.jsonl"
out=$(run 2>/dev/null); has '| reset |'; has 'too little data'
# another account's usage is not comparable
past 3 4 90 .claude-5 > "$led/history.jsonl"
out=$(run --json 2>/dev/null); json 'r.pace.reason==="noUsage" && r.pace.perHour>0 && r.pace.ready===null'
# a report 20 minutes old is too little to judge
past 0.33 2 20 .claude-2 > "$led/history.jsonl"
out=$(run 2>/dev/null); has 'too little data'; case "$out" in *'per hour'*) fail "guessed a pace";; esac

# --save appends one line (also after a broken one) and the next report compares with it
printf 'broken' > "$led/history.jsonl"
run --save >/dev/null 2>"$tmp/err"; grep -q 'history.jsonl line 1' "$tmp/err" || fail "broken history not warned"
[ "$(grep -c '"done":\[' "$led/history.jsonl")" = 1 ] && [ "$(wc -l < "$led/history.jsonl" | tr -d ' ')" = 2 ] || fail "--save did not append one line"
out=$(run 2>/dev/null); has 'Change since 2'; has '| 3 left | ➖ |'
out=$(run --lang=ro 2>/dev/null); has 'Proiect'; has '66,7 %'; has 'Ritm'
# --dir names the ledger folder
cp -R "$led" "$tmp/other"; out=$(CLAUDE_SESSIONS_ROOT=/nonexistent run --dir="$tmp/other" --json 2>/dev/null); json 'r.n===9'
# a NEW line never replaces a row, a "|" in its text is no new column, broken dates and an empty ledger make no figures
mkdir "$tmp/new"; echo '[{"id":"n0","area":"web","ask":"x","state":"LIVE"}]' > "$tmp/new/ledger.json"
printf 'NEW | n1 | web | pay page | IN_WORK | p | s | t\nNEW | n1 | app | dark | LIVE | p | s | t\nNEW | n3 | web | a|b | LIVE | p | s | t\n' > "$tmp/new/closed.txt"
echo '{"t":"x","areas":{},"ok":1,"n":1}' > "$tmp/new/history.jsonl"
out=$(run --dir="$tmp/new" --json 2>"$tmp/err"); json 'r.n===2 && r.ok===1 && !r.areas.app && r.previous===null'
grep -q 'line 2 adds id "n1"' "$tmp/err" && grep -q 'line 3 is malformed' "$tmp/err" || fail "NEW lines not warned"
rm "$tmp/new/closed.txt" "$tmp/new/history.jsonl"; echo '[]' > "$tmp/new/ledger.json"; out=$(run --dir="$tmp/new" 2>/dev/null); has 'no asks in the ledger yet'
echo "ok report"
