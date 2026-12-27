#!/bin/sh
# sh test/burn.test.sh : burn.mjs counts each message once, only inside the window, at list price, and says who started the turns.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
cat > "$tmp/make.mjs" <<'JS'
import fs from 'node:fs';
const home = process.argv[2];
const dir = `${home}/.claude-0/projects/-work-app`;
fs.mkdirSync(`${dir}/s1/subagents`, { recursive: true });
const at = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const row = (type, h, more) => ({ type, timestamp: at(h), cwd: '/work/app', ...more });
const say = (id, h, usage, more = {}, model = 'claude-opus-5-5') => row('assistant', h, { message: { id, model, usage, content: [], ...more } });
const ask = (h, content, more = {}) => row('user', h, { message: { content }, ...more });
const M = 1e6;
const main = [
  { type: 'custom-title', customTitle: 'claude0-main' },
  say('old', 25, { output_tokens: 9 * M }),                       // outside 24 h
  ask(23, 'hello', { origin: { kind: 'human' } }),
  say('a', 23, { cache_read_input_tokens: 1 * M, output_tokens: 1 }), // first row of a, replaced by the next
  say('a', 23, { cache_read_input_tokens: 1 * M, output_tokens: 1 * M }, { content: [{ type: 'tool_use', id: 't1', name: 'Read' }] }), // 0.2 + 20
  ask(22, [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'x'.repeat(4000) }, { type: 'image', source: { data: 'A'.repeat(100000) } }] }]),
  ask(3, 'Another Claude session sent a message:\n<cross-session-message>hi</cross-session-message>', { isMeta: true, origin: { kind: 'peer' } }),
  ask(3, '[Image: original 1x1]', { isMeta: true }),                 // accompanies the turn, starts none
  say('b', 3, { cache_read_input_tokens: 3 * M }),                   // 0.6
  ask(2, '<task-notification>done</task-notification>'),
  say('c', 2, { input_tokens: 1000, cache_creation_input_tokens: 2000, cache_creation: { ephemeral_1h_input_tokens: 1000, ephemeral_5m_input_tokens: 1000 } }), // 0.004 + 0.008 + 0.005
  { type: 'api-request-blob', data: 'z'.repeat(3 * M) },
];
const write = (f, rows) => fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n') + '\n{"type":"assistant","half');
write(`${dir}/s1.jsonl`, main);
write(`${dir}/s1/subagents/agent-1.jsonl`, [ask(1, 'brief'), say('h', 1, { output_tokens: 1 * M }, {}, 'claude-opus-9-9')]); // unknown: 20
write(`${dir}/fork.jsonl`, main.slice(1, 6));                        // a resumed copy must add nothing
write(`${dir}/stale.jsonl`, [say('z', 1, { output_tokens: 9 * M })]);
fs.utimesSync(`${dir}/stale.jsonl`, new Date(0), new Date(0));       // unchanged in the window: not read
JS
node "$tmp/make.mjs" "$tmp"
run() { CLAUDE_SESSIONS_HOME="$tmp" CLAUDE_CONFIG_DIR="$tmp/.claude-0" TZ=Pacific/Auckland node "$here/bin/burn.mjs" "$@"; }
run claude0 --json > "$tmp/out.json"
cat > "$tmp/check.mjs" <<'JS'
import assert from 'node:assert/strict';
import fs from 'node:fs';
const r = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a} != ${b}`);
near(r.totalUSD, 20.2 + 0.6 + 0.017 + 20, 'total');
assert.equal(r.steps, 4);
near(r.kinds.cacheRead, 0.8 / r.totalUSD, 'cache read share');
near(r.kinds.cacheWrite, 0.013 / r.totalUSD, 'cache write share');
near(r.turns.message.rereadShare, 0.75, 'messages');
near(r.turns.typed.rereadShare, 0.25, 'typed');
assert.deepEqual([r.turns.typed.turns, r.turns.message.turns, r.turns.background.turns], [1, 1, 1]);
assert.deepEqual(r.tools, [{ name: 'Read', tokens: 1000, results: 1 }]);
assert.deepEqual(r.sessions.map((s) => [s.session, s.who, s.steps]), [['claude0-main (/work/app)', 'main', 3], ['claude0-main (/work/app)', 'helpers', 1]]);
assert.match(r.unknownModels.join(), /claude-opus-9-9 \(counted as opus 5\.6\)/);
near(r.context['over 300k'], 20.8 / r.totalUSD, 'context bands');
assert.equal(r.advice.length, 4);
assert.match(r.advice.join('\n'), /compact earlier[\s\S]*messages from other sessions[\s\S]*Helpers on an expensive model[\s\S]*No compaction/);
JS
node "$tmp/check.mjs" "$tmp/out.json" || { echo "FAIL: numbers"; exit 1; }
for a in claude-0 0; do run "$a" --json | grep -q '"steps": 4' || { echo "FAIL: account form $a"; exit 1; }; done
run | grep -q 'at API list price' || { echo "FAIL: default account"; exit 1; }
run 0 --hours=30 --json | grep -q '"steps": 5,' || { echo "FAIL: longer window"; exit 1; }
if run claude7 >/dev/null 2>&1; then echo "FAIL: unknown account should exit 1"; exit 1; fi
d=$(ls -d "$tmp"/.claude-0/projects/*/ | head -1); ln -s "$tmp/gone" "${d}dangling.jsonl"; run 0 --json | grep -q '"steps": 4' || { echo "FAIL: a dangling link must not matter"; exit 1; }
echo "ok burn"
