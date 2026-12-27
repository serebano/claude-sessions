#!/usr/bin/env node
// report [--save] [--lang=en|ro] [--config-dir=<dir>] [--dir=<ledger folder>] [--json]
// The hourly progress report of a team of sessions, as markdown, from <workspace>/.coordination/ledger/:
//   ledger.json    [{ "id", "area", "ask", "state", "owner" }]
//   closed.txt     appended by the sessions: "id | STATE | proof | session | UTC time" (last line per id wins)
//                  or "NEW | id | area | ask | STATE | proof | session | UTC time"
//   history.jsonl  one snapshot per --save; "change" and "pace" are measured against it
// Delivered = LIVE or DONE; WITHDRAWN is not counted; every other state is open.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { HOME, accountDir } from './session-folders.mjs';

const BAR = { green: 80, yellow: 55 }; // percent from which a bar turns green / yellow; red below
const MIN_HOURS = 1;                   // shorter than this, a rate is a guess
const DELIVERED = ['LIVE', 'DONE'];

const TEXT = {
  en: {
    now: 'Now', since: 'Change since', noSaved: 'no saved report yet', project: 'Project', usage: 'Usage (week)', delivered: 'Delivered',
    left: 'left', unknown: 'not known', reset: 'reset', area: 'Area', progress: 'Progress', change: 'Change', fresh: 'new', pace: 'Pace',
    little: 'too little data yet (needs a saved report at least 1 hour old in this usage week)', all: 'everything is delivered.', empty: 'no asks in the ledger yet.',
    rate: (r, t) => `${r} delivered per hour since ${t}`, noUsage: 'usage: too little data to say if the rest is ready in time',
    flat: 'usage did not rise: no estimate', stalled: 'no net delivery: at this pace the rest will not be ready',
    verdict: (yes, a, b) => `${yes ? 'the rest is ready before the usage is gone' : 'the usage is gone before the rest is ready'} (rest ~${a} h, usage ~${b} h)`,
    create: (d) => `No ledger yet: create ${d}/ledger.json, an array of {id, area, ask, state, owner}.`,
    example: (e, d) => `Copy ${e} as a start; sessions then append "id | STATE | proof | session | UTC time" to ${d}/closed.txt.`,
  },
  ro: {
    now: 'Acum', since: 'Schimbare față de', noSaved: 'niciun raport salvat încă', project: 'Proiect', usage: 'Consum (săptămână)', delivered: 'Livrate',
    left: 'rămase', unknown: 'necunoscut', reset: 'resetat', area: 'Zonă', progress: 'Progres', change: 'Schimbare', fresh: 'nouă', pace: 'Ritm',
    little: 'date prea puține (trebuie un raport salvat de cel puțin 1 oră în această săptămână de consum)', all: 'totul este livrat.', empty: 'încă nu e nicio cerere în registru.',
    rate: (r, t) => `${r} livrate pe oră de la ${t}`, noUsage: 'consum: date prea puține ca să spun dacă restul e gata la timp',
    flat: 'consumul nu a crescut: fără estimare', stalled: 'nimic livrat net: în ritmul acesta restul nu va fi gata',
    verdict: (yes, a, b) => `${yes ? 'restul e gata înainte să se termine consumul' : 'consumul se termină înainte să fie gata restul'} (rest ~${a} h, consum ~${b} h)`,
    create: (d) => `Încă nu există registru: creează ${d}/ledger.json, o listă de {id, area, ask, state, owner}.`,
    example: (e, d) => `Pornește de la ${e}; sesiunile adaugă apoi "id | STATE | dovada | sesiune | ora UTC" în ${d}/closed.txt.`,
  },
};

const fail = (msg) => { console.error(msg); process.exit(1); };
const warn = (msg) => console.error(`warning: ${msg}`);
let args;
try {
  args = parseArgs({ options: { save: { type: 'boolean' }, json: { type: 'boolean' }, lang: { type: 'string', default: 'en' }, dir: { type: 'string' }, 'config-dir': { type: 'string' } } }).values;
} catch (e) { fail(`${e.message}\nusage: report [--save] [--lang=en|ro] [--config-dir=<dir>] [--dir=<ledger folder>] [--json]`); }
const T = TEXT[args.lang] || fail(`unknown --lang=${args.lang} (en, ro)`);

// Same search as list-sessions.mjs.
function findRoot() {
  const has = (d) => fs.existsSync(path.join(d, '.coordination'));
  const copied = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  if (has(copied)) return copied;
  for (let d = process.cwd(); d !== path.dirname(d); d = path.dirname(d)) if (has(d)) return d;
  try { return JSON.parse(fs.readFileSync(path.join(HOME, '.claude-sessions/config.json'), 'utf8')).workspace || copied; } catch { return copied; }
}
const dir = path.resolve(args.dir || path.join(process.env.CLAUDE_SESSIONS_ROOT || findRoot(), '.coordination/ledger'));
const file = (name) => path.join(dir, name);
const lines = (name) => (fs.existsSync(file(name)) ? fs.readFileSync(file(name), 'utf8').split('\n') : []);

if (!fs.existsSync(file('ledger.json'))) {
  const example = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates', 'ledger.example.json');
  console.log(`${T.create(dir)}\n${T.example(example, dir)}`);
  process.exit(1);
}

function readRows() {
  let list;
  try { list = JSON.parse(fs.readFileSync(file('ledger.json'), 'utf8')); } catch (e) { fail(`${file('ledger.json')} is not valid JSON: ${e.message}`); }
  if (!Array.isArray(list)) fail(`${file('ledger.json')} must be an array of {id, area, ask, state, owner}`);
  const rows = new Map();
  list.forEach((r, i) => {
    if (!r?.id) return warn(`ledger.json row ${i + 1} has no id, not counted`);
    if (rows.has(String(r.id))) warn(`ledger.json has id ${r.id} twice, the later row counts`);
    rows.set(String(r.id), { area: r.area || 'other', state: String(r.state || 'NOT_STARTED').toUpperCase() });
  });
  lines('closed.txt').forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const p = line.split('|').map((x) => x.trim());
    const add = p[0].toUpperCase() === 'NEW';
    const [id, state, proof] = add ? [p[1], p[4], p[5]] : p;
    if ((add ? p.length !== 8 : p.length < 5) || !id || !proof || !/^[A-Za-z][\w-]*$/.test(state)) return warn(`closed.txt line ${i + 1} is malformed, not applied: ${line}`);
    if (!add && !rows.has(id)) return warn(`closed.txt line ${i + 1} has an unknown id "${id}", not applied: ${line}`);
    if (add && rows.has(id)) return warn(`closed.txt line ${i + 1} adds id "${id}" that exists already, not applied: ${line}`);
    rows.set(id, { area: add ? p[2] || 'other' : rows.get(id).area, state: state.toUpperCase() });
  });
  return rows;
}

// Week usage of one account, from the claude-usage skill when that account has it.
function weekUsage(config) {
  const cli = path.join(config, 'skills/claude-usage/bin/claude-usage.mjs');
  if (!fs.existsSync(cli)) return null;
  const out = spawnSync(process.execPath, [cli, '--plain', '--config-dir', config], { encoding: 'utf8', timeout: 40000 }).stdout || '';
  const m = out.match(/\bweek (\d+(?:\.\d+)?)\s*%/);
  return m ? Number(m[1]) : null;
}

const pct = (ok, n) => (n ? (100 * ok) / n : 0);
function snapshot(rows) {
  const config = path.resolve((args['config-dir'] || process.env.CLAUDE_CONFIG_DIR || accountDir('claude')).replace(/^~(?=\/|$)/, HOME));
  const cur = { t: new Date().toISOString(), n: 0, ok: 0, week: weekUsage(config), account: path.basename(config), areas: Object.create(null), done: [] };
  for (const [id, r] of rows) {
    if (r.state === 'WITHDRAWN') continue;
    const a = (cur.areas[r.area] ||= [0, 0]);
    cur.n++; a[1]++;
    if (DELIVERED.includes(r.state)) { cur.ok++; a[0]++; cur.done.push(id); }
  }
  return cur;
}

const history = lines('history.jsonl').flatMap((l, i) => {
  if (!l.trim()) return [];
  try { const h = JSON.parse(l); if (Number.isFinite(Date.parse(h.t)) && h.areas && Number.isFinite(h.ok) && Number.isFinite(h.n)) return [h]; } catch { /* warned below */ }
  warn(`history.jsonl line ${i + 1} is not a snapshot, skipped`);
  return [];
});

// Usage is only comparable within one account and one week.
const comparable = (a, b) => a.week != null && b.week != null && a.account === b.account && Math.abs(Date.parse(b.t) - Date.parse(a.t)) < 7 * 86400e3;
function pace(cur) {
  const all = [...history, cur];
  let from = 0; let last = null;
  all.forEach((s, i) => { if (!comparable(s, cur)) return; if (last != null && s.week < last) from = i; last = s.week; });
  const seg = all.slice(from);
  const hours = (a, b) => (Date.parse(b.t) - Date.parse(a.t)) / 3600e3;
  const p = { since: seg[0].t, perHour: null, rest: cur.n - cur.ok, hoursToDone: null, hoursOfUsage: null, ready: null, reason: null };
  if (!cur.n) return { ...p, reason: 'empty' };
  if (!p.rest) return { ...p, reason: 'all' };
  if (hours(seg[0], cur) < MIN_HOURS) return { ...p, reason: 'little' };
  p.perHour = (cur.ok - seg[0].ok) / hours(seg[0], cur);
  const known = seg.filter((s) => comparable(s, cur));
  const [a, b] = [known[0], known.at(-1)];
  if (!a || hours(a, b) < MIN_HOURS) return { ...p, reason: 'noUsage' };
  // Both rates over the same window, else an old quiet day distorts one of them.
  const delivery = (b.ok - a.ok) / hours(a, b);
  const burn = (b.week - a.week) / hours(a, b);
  if (delivery <= 0) return { ...p, ready: false, reason: 'stalled' };
  if (burn <= 0) return { ...p, reason: 'flat' };
  p.hoursToDone = p.rest / delivery;
  p.hoursOfUsage = (100 - b.week) / burn;
  return { ...p, ready: p.hoursToDone <= p.hoursOfUsage };
}

const num = (x, d = 1) => (args.lang === 'ro' ? x.toFixed(d).replace('.', ',') : x.toFixed(d));
const when = (t) => { const d = new Date(t); const two = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`; };
const mark = (x, d = 1) => (Math.abs(x) < 0.05 ? '➖' : `${x > 0 ? '🔺 +' : '🔻 '}${num(x, d)}`);
const squares = (p, color) => { const k = p >= 100 ? 10 : Math.min(9, Math.round(p / 10)); return color.repeat(k) + '⬜'.repeat(10 - k); };
const bar = (p) => squares(p, p >= BAR.green ? '🟩' : p >= BAR.yellow ? '🟨' : '🟥');
const cell = (s) => String(s).replace(/\|/g, '\\|');

function markdown(cur, prev, p) {
  const project = pct(cur.ok, cur.n);
  let usage = '➖';
  if (prev && comparable(prev, cur)) usage = cur.week < prev.week ? T.reset : mark(cur.week - prev.week, 0);
  const out = [
    `| | ${T.now} | | ${prev ? `${T.since} ${when(prev.t)}` : T.noSaved} |`, '|---|--:|---|--:|',
    `| 🎯 **${T.project}** | **${num(project)} %** | ${bar(project)} | ${prev ? mark(project - pct(prev.ok, prev.n)) : '➖'} |`,
    `| ⚡ **${T.usage}** | **${cur.week == null ? T.unknown : `${cur.week} %`}** | ${cur.week == null ? '' : squares(cur.week, '🟦')} | ${usage} |`,
    `| ✅ **${T.delivered}** | **${cur.ok} / ${cur.n}** | ${cur.n - cur.ok} ${T.left} | ${prev ? mark(cur.ok - prev.ok, 0) : '➖'} |`,
    '', `| ${T.area} | ${T.progress} | % | ${T.delivered} | ${T.change} |`, '|---|---|--:|--:|--:|',
  ];
  const areas = Object.entries(cur.areas).sort(([x, a], [y, b]) => pct(...b) - pct(...a) || x.localeCompare(y));
  for (const [name, [ok, n]] of areas) {
    const q = prev && Object.hasOwn(prev.areas, name) ? prev.areas[name] : null;
    const change = q ? mark(pct(ok, n) - pct(...q)) : prev ? T.fresh : '➖';
    out.push(`| ${cell(name)} | ${bar(pct(ok, n))} | **${Math.floor(pct(ok, n))}** | ${ok}/${n} | ${change} |`);
  }
  const parts = [];
  if (p.perHour != null) parts.push(T.rate(num(p.perHour), when(p.since)));
  if (p.hoursToDone != null) parts.push(T.verdict(p.ready, num(p.hoursToDone), num(p.hoursOfUsage)));
  else parts.push(T[p.reason]);
  return [...out, '', `**${T.pace}:** ${parts.join(' · ')}`].join('\n');
}

const cur = snapshot(readRows());
const prev = history.at(-1) || null;
const p = pace(cur);
console.log(args.json ? JSON.stringify({ ...cur, percent: pct(cur.ok, cur.n), previous: prev, pace: p }) : markdown(cur, prev, p));
if (args.save) {
  const old = fs.existsSync(file('history.jsonl')) ? fs.readFileSync(file('history.jsonl'), 'utf8') : '';
  fs.appendFileSync(file('history.jsonl'), `${old && !old.endsWith('\n') ? '\n' : ''}${JSON.stringify(cur)}\n`);
}
