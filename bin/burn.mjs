#!/usr/bin/env node
// burn [account ...] [--hours=24] [--json] : where does the usage of an account go?   e.g. `node bin/burn.mjs claude0 --hours=6`
//
// Reads only <account>/projects/**/*.jsonl changed inside the window and weighs every model step at API list price.
// Accounts: claude0, claude-0, 0, claude (= ~/.claude); default: $CLAUDE_CONFIG_DIR, else ~/.claude.
import fs from 'node:fs';
import path from 'node:path';
import { HOME, accountDir, short, show, transcriptFolder } from './session-folders.mjs';

// USD per million tokens: input, 5m cache write, 1h cache write, cache read, output.
// Source: https://platform.claude.com/docs/en/about-claude/pricing (read 2026-12-27). Newest version first per family.
const PRICES = {
  fable: { 5.2: [8, 10, 16, 0.2, 40], 5.1: [10, 12.5, 20, 0.25, 50], 5: [10, 12.5, 20, 1, 50] },
  opus: { 5.6: [4, 5, 8, 0.2, 20], 5.5: [4, 5, 8, 0.2, 20], 5: [5, 6.25, 10, 0.5, 25], 4.8: [5, 6.25, 10, 0.5, 25], 4.7: [5, 6.25, 10, 0.5, 25], 4.6: [5, 6.25, 10, 0.5, 25], 4.5: [5, 6.25, 10, 0.5, 25], 4.1: [15, 18.75, 30, 1.5, 75], 4: [15, 18.75, 30, 1.5, 75] },
  sonnet: { 5.6: [2, 2.5, 4, 0.1, 10], 5.5: [2, 2.5, 4, 0.1, 10], 5: [2, 2.5, 4, 0.2, 10], 4.6: [3, 3.75, 6, 0.3, 15], 4.5: [3, 3.75, 6, 0.3, 15], 4: [3, 3.75, 6, 0.3, 15] },
  haiku: { 5.5: [0.1, 0.125, 0.2, 0.01, 0.5], 4.5: [1, 1.25, 2, 0.1, 5] },
};
const HAIKU_LONG = [0.5, 0.625, 1, 0.05, 2.5]; // Haiku 5.5 only: prompts over 100k
const EXPENSIVE = 20; // output USD/MTok from which a helper counts as running on an expensive model (Opus, Fable)

const unknown = new Set();
function priceOf(model, context, speed) {
  const id = String(model);
  const family = id.match(/fable|mythos|opus|sonnet|haiku/)?.[0].replace('mythos', 'fable');
  const v = id.match(/(?:fable|mythos|opus|sonnet|haiku)-(\d)(?:-(\d{1,2}))?(?!\d)/);
  const version = v && Number(v[2] ? `${v[1]}.${v[2]}` : v[1]);
  const table = PRICES[family || 'opus'];
  let p = family && table[version];
  if (!p) {
    const newest = Math.max(...Object.keys(table).map(Number));
    unknown.add(`${id} (counted as ${family || 'opus'} ${newest})`);
    p = table[newest];
  } else if (family === 'haiku' && version === 5.5 && context > 100_000) p = HAIKU_LONG;
  return speed === 'fast' ? p.map((x) => x * 2) : p; // fast mode is twice the list price
}

const args = process.argv.slice(2);
const hours = Number(args.find((a) => a.startsWith('--hours='))?.slice(8) ?? 24);
const asJson = args.includes('--json');
const bad = args.find((a) => a.startsWith('--') && a !== '--json' && !a.startsWith('--hours='));
if (bad || !(hours > 0)) { console.error('usage: burn [account ...] [--hours=24] [--json]'); process.exit(1); }
const named = args.filter((a) => !a.startsWith('--'));
const accounts = (named.length ? named : [null]).map((a) => {
  const dir = a === null ? process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude') : accountDir(/^\d+$/.test(a) ? `claude-${a}` : a);
  if (!fs.existsSync(dir)) { console.error(`No account folder ${short(dir)}`); process.exit(1); }
  return { name: a ?? short(dir), dir };
});
const since = Date.now() - hours * 3600e3;

function transcripts(dir, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) transcripts(p, out);
    else if (e.name.endsWith('.jsonl')) {
      let s; try { s = fs.statSync(p); } catch { continue; } // a dangling link, or deleted meanwhile
      if (s.mtimeMs >= since) out.push({ file: p, born: s.birthtimeMs || s.mtimeMs });
    }
  }
  return out;
}

// Lines as bytes, so that the big rows that cannot matter are never turned into strings.
function* lines(file) {
  let fd; try { fd = fs.openSync(file, 'r'); } catch { return; }
  const chunk = Buffer.alloc(1 << 20);
  let rest = [];
  try {
    for (let n; (n = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0;) {
      const part = chunk.subarray(0, n);
      let from = 0;
      for (let at; (at = part.indexOf(10, from)) >= 0; from = at + 1) {
        yield rest.length ? Buffer.concat([...rest, part.subarray(from, at)]) : part.subarray(from, at);
        rest = [];
      }
      if (from < n) rest.push(Buffer.from(part.subarray(from)));
    }
    if (rest.length) yield Buffer.concat(rest);
  } finally { fs.closeSync(fd); }
}
const WANTED = ['"type":"assistant"', '"type":"user"', '"type":"custom-title"', '"type":"agent-name"', '"compact_boundary"'];

// Who started a turn; null when the row only accompanies one (tool result, summary, skill text, image note).
function cause(o) {
  const c = o.message?.content;
  if (o.isCompactSummary || o.turnCompanion || o.sourceToolUseID || (Array.isArray(c) && c.some((x) => x.type === 'tool_result'))) return null;
  const kind = o.origin?.kind;
  if (o.isMeta && !kind && !o.promptSource) return null;
  if (kind === 'human') return 'typed';
  const text = typeof c === 'string' ? c : (c || []).map((x) => x.text || '').join('\n');
  if (kind === 'peer' || (!kind && text.includes('cross-session-message'))) return 'message';
  return kind === 'task-notification' || text.includes('<task-notification>') ? 'background' : 'typed';
}
// Characters of a tool result as text; pictures and documents are not text.
const textLength = (c) => (typeof c === 'string' ? c.length
  : Array.isArray(c) ? c.reduce((n, x) => n + textLength(x), 0)
  : !c || c.type === 'image' || c.type === 'document' ? 0 : c.type === 'text' ? (c.text || '').length : JSON.stringify(c).length);

const steps = new Map(); // message id -> one model step, whatever number of rows and files repeat it
const sessions = new Map();
const toolNames = new Map();
const results = new Set();
const tools = new Map();
const compactions = new Set();
let turnCount = 0;
for (const account of accounts) {
  for (const { file } of transcripts(path.join(account.dir, 'projects')).sort((a, b) => a.born - b.born)) {
    const parts = file.split(path.sep);
    const sub = parts.lastIndexOf('subagents');
    const id = sub > 0 ? parts[sub - 1] : path.basename(file, '.jsonl');
    const key = `${account.name} ${id}`;
    const session = sessions.get(key) || { id, account: account.name, name: null, cwd: null };
    sessions.set(key, session);
    let started = 'typed'; let turn = ++turnCount;
    for (const raw of lines(file)) {
      if (!WANTED.some((w) => raw.includes(w))) continue;
      let o; try { o = JSON.parse(raw.toString()); } catch { continue; } // the last row may be half written
      if (sub < 0) {
        if (o.type === 'custom-title' || o.type === 'agent-name') session.name = o.customTitle || o.agentName || session.name;
        if (!session.cwd && o.cwd) session.cwd = transcriptFolder(file, `"cwd":${JSON.stringify(o.cwd)}`);
      }
      // Rows before the window still say what started the turn that runs into it.
      if (o.type === 'user') { const c = cause(o); if (c) { started = c; turn = ++turnCount; } }
      const time = Date.parse(o.timestamp);
      if (!(time >= since)) continue;
      if (o.type === 'system' && o.subtype === 'compact_boundary') compactions.add(o.uuid || `${key} ${time}`);
      const m = o.message;
      if (!m) continue;
      for (const c of Array.isArray(m.content) ? m.content : []) {
        if (c.type === 'tool_use') toolNames.set(c.id, c.name);
        else if (c.type === 'tool_result' && !results.has(c.tool_use_id)) {
          results.add(c.tool_use_id);
          const name = toolNames.get(c.tool_use_id) || 'unknown tool';
          const t = tools.get(name) || { name, chars: 0, results: 0 };
          t.chars += textLength(c.content); t.results += 1; tools.set(name, t);
        }
      }
      if (o.type !== 'assistant' || !m.usage) continue;
      const mid = m.id || o.uuid;
      const old = steps.get(mid);
      if (!old) steps.set(mid, { file, key, helper: sub >= 0, started, turn, model: m.model, usage: m.usage });
      // The last row of a message carries its final usage; a copy in a resumed or forked file never lowers it.
      else if (old.file === file || (m.usage.output_tokens || 0) > (old.usage.output_tokens || 0)) old.usage = m.usage;
    }
  }
}

const sum = { total: 0, steps: 0, read: 0, write: 0, input: 0, output: 0, mainContext: 0, mainSteps: 0, mainRead: 0, expensiveHelpers: 0 };
const bands = { 'under 100k': 0, '100-200k': 0, '200-300k': 0, 'over 300k': 0 };
const models = {};
const rows = new Map();
const causes = Object.fromEntries(['message', 'background', 'typed'].map((c) => [c, { turns: new Set(), read: 0 }]));
for (const s of steps.values()) {
  const u = s.usage;
  const input = u.input_tokens || 0; const read = u.cache_read_input_tokens || 0; const out = u.output_tokens || 0;
  const hour = u.cache_creation?.ephemeral_1h_input_tokens || 0;
  const written = Math.max(u.cache_creation_input_tokens || 0, hour + (u.cache_creation?.ephemeral_5m_input_tokens || 0));
  const context = input + read + written;
  if (!context && !out) continue; // rows the program writes itself ("<synthetic>")
  const p = priceOf(s.model, context, u.speed);
  const cost = { input: input * p[0] / 1e6, write: ((written - hour) * p[1] + hour * p[2]) / 1e6, read: read * p[3] / 1e6, output: out * p[4] / 1e6 };
  const all = cost.input + cost.write + cost.read + cost.output;
  sum.total += all; sum.steps += 1;
  for (const k of Object.keys(cost)) sum[k] += cost[k];
  bands[Object.keys(bands)[context < 100_000 ? 0 : context < 200_000 ? 1 : context <= 300_000 ? 2 : 3]] += all;
  models[s.model] = (models[s.model] || 0) + all;
  const rowKey = `${s.key} ${s.helper}`;
  const row = rows.get(rowKey) || { key: s.key, who: s.helper ? 'helpers' : 'main', cost: 0, steps: 0, context: 0 };
  row.cost += all; row.steps += 1; row.context += context; rows.set(rowKey, row);
  if (s.helper) { if (p[4] >= EXPENSIVE) sum.expensiveHelpers += all; }
  else {
    sum.mainContext += context; sum.mainSteps += 1; sum.mainRead += cost.read;
    causes[s.started].turns.add(s.turn); causes[s.started].read += cost.read;
  }
}

const of = (x, whole = sum.total) => (whole ? x / whole : 0);
const shares = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, of(v)]));
const report = {
  accounts: accounts.map((a) => a.name), hours, totalUSD: sum.total, steps: sum.steps,
  kinds: shares({ cacheRead: sum.read, cacheWrite: sum.write, uncachedInput: sum.input, output: sum.output }),
  models: shares(models), context: shares(bands), averageContext: Math.round(of(sum.mainContext, sum.mainSteps)),
  sessions: [...rows.values()].sort((a, b) => b.cost - a.cost).slice(0, 15).map((r) => {
    const s = sessions.get(r.key);
    const name = show(s.name || s.id.slice(0, 8), s.cwd);
    return { session: accounts.length > 1 ? `${s.account}: ${name}` : name, who: r.who, share: of(r.cost), steps: r.steps, averageContext: Math.round(r.context / r.steps) };
  }),
  turns: Object.fromEntries(Object.entries(causes).map(([k, v]) => [k, { turns: v.turns.size, rereadShare: of(v.read, sum.mainRead) }])),
  tools: [...tools.values()].sort((a, b) => b.chars - a.chars).slice(0, 5).map((t) => ({ name: t.name, tokens: Math.round(t.chars / 4), results: t.results })),
  compactions: compactions.size, expensiveHelpersShare: of(sum.expensiveHelpers), unknownModels: [...unknown],
};

const pct = (x) => `${Math.round(x * 100)} %`;
const k = (n) => `${Math.round(n / 1000)}k`;
report.advice = [
  report.averageContext > 200_000 && `Average context is ${k(report.averageContext)}: compact earlier (/compact, or a lower auto-compact limit) or start a fresh session per task.`,
  report.turns.message.rereadShare > 0.25 && `Turns started by messages from other sessions hold ${pct(report.turns.message.rereadShare)} of the re-reading: send fewer, batch them, no acknowledgements.`,
  report.expensiveHelpersShare > 0.3 && `Helpers on an expensive model are ${pct(report.expensiveHelpersShare)} of the cost: name a cheaper model for routine helper work.`,
  !report.compactions && report.averageContext > 100_000 && 'No compaction in this window while the context is large: check that automatic compaction is on.',
  report.turns.background.rereadShare > 0.25 && `Turns started by finished background work hold ${pct(report.turns.background.rereadShare)} of the re-reading: wait for fewer, larger jobs.`,
  report.kinds.cacheWrite > 0.3 && `Writing the cache is ${pct(report.kinds.cacheWrite)} of the cost: avoid long idle gaps and changes that rebuild the context.`,
].filter(Boolean).slice(0, 4);

if (asJson) console.log(JSON.stringify(report, null, 2));
else if (!sum.steps) console.log(`No model steps in the last ${hours} h for ${report.accounts.join(', ')}.`);
else {
  const table = (head, body) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...body.map((r) => `| ${r.map((c) => String(c).replaceAll('|', '/')).join(' | ')} |`)].join('\n');
  const list = (o) => Object.entries(o).filter(([, v]) => v >= 0.005).sort((a, b) => b[1] - a[1]).map(([n, v]) => `${n} ${pct(v)}`).join(', ');
  const { cacheRead, cacheWrite, uncachedInput, output } = report.kinds;
  console.log([
    `# Usage of ${report.accounts.join(', ')}, last ${hours} h`,
    `**$${sum.total.toFixed(2)} at API list price**, ${sum.steps} model steps. A relative weight only: not what a subscription pays, nor how its limit is counted.`,
    `- By kind: re-reading context (cache read) ${pct(cacheRead)}, writing to the cache ${pct(cacheWrite)}, uncached input ${pct(uncachedInput)}, output ${pct(output)}`,
    `- By model: ${list(report.models)}`,
    `- By context size: ${Object.entries(report.context).map(([n, v]) => `${n} ${pct(v)}`).join(', ')}`,
    `- Compactions: ${report.compactions}; average context of the main sessions: ${k(report.averageContext)}`,
    ...(unknown.size ? [`- Unknown model prices: ${report.unknownModels.join(', ')}`] : []),
    '\n## Sessions (top 15 rows)',
    table(['Session (folder)', 'Who', 'Share', 'Steps', 'Avg context'], report.sessions.map((r) => [r.session, r.who, pct(r.share), r.steps, k(r.averageContext)])),
    '\n## What started the turns (main sessions)',
    table(['Started by', 'Turns', 'Share of re-reading'], Object.entries(report.turns).map(([n, v]) => [{ message: 'message from another session', background: 'finished background work', typed: 'typed or timer' }[n], v.turns, pct(v.rereadShare)])),
    '\n## Largest tool results',
    table(['Tool', 'About tokens of text', 'Results'], report.tools.map((t) => [t.name, k(t.tokens), t.results])),
    '\n## What to do',
    ...(report.advice.length ? report.advice.map((a) => `- ${a}`) : ['- Nothing stands out on these numbers.']),
  ].join('\n'));
}
