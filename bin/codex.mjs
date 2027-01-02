// claude-sessions codex: give work to Codex from Claude Code. Node only, no dependencies.
//   check                                   installed? signed in? usage left, and how many tasks at once
//   copy <copy> --repo <path> [--ref <branch>] [--branch <new>]    a clone of its own for Codex, on a new branch
//   start <task> --copy <copy> --file <task.md> [--title ..] [--effort low|medium|high|..] [--model ..]
//         [--read <folder>].. [--hours 2] [--owner <session>] [--continue <task>] [--dry-run]
//   status [--json] | wait <task>.. [--all] | answer <task> | stop <task> | take <task>.. --owner <session>
// Everything is on disk in one work room that all accounts of this user share. A task runs by itself: it goes on when
// the Claude session that started it ends, and any other account can read its answer.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HOME, short } from './session-folders.mjs';

const ME = fileURLToPath(import.meta.url);
const KIT = path.resolve(path.dirname(ME), '..');
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const json = (p) => { try { return JSON.parse(read(p)); } catch { return null; } };
const die = (m, code = 1) => { console.error(m); process.exit(code); };
const config = json(path.join(HOME, '.claude-sessions/config.json')) || {};
export const ROOM = path.resolve(process.env.CLAUDE_SESSIONS_CODEX_ROOM || config.codexRoom || path.join(HOME, '.claude-sessions/codex'));
const TASKS = path.join(ROOM, 'tasks'); const TMP = path.join(ROOM, 'tmp'); const COPIES = path.join(ROOM, 'copies');
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const okName = (n, what) => (/^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/.test(n || '') ? n : die(`${what}: letters, digits, dot and dash only`));
const fileOf = (task, f) => path.join(TASKS, okName(task, 'task'), f);
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

function options(args, many = [], flags = []) {
  const o = { _: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('--')) { o._.push(a); continue; }
    const k = a.slice(2);
    if (flags.includes(k)) { o[k] = true; continue; }
    const v = args[++i]; if (v === undefined) die(`${a} needs a value`);
    if (many.includes(k)) (o[k] ||= []).push(v); else o[k] = v;
  }
  return o;
}
const only = (o, names) => { for (const k of Object.keys(o)) if (k !== '_' && !names.includes(k)) die(`unknown option --${k}`); };

// Git in a copy Codex wrote in: its hooks and helpers never run on our side of the wall.
const git = (dir, ...a) => spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-C', dir, ...a], { encoding: 'utf8' });
const must = (r, what) => (r.status === 0 ? r.stdout.trim() : die(`${what}: ${(r.stderr || r.error || '').toString().trim()}`));

function program() {
  const found = (process.env.PATH || '').split(':').map((d) => path.join(d, 'codex')).find((p) => fs.existsSync(p));
  return found ? { bin: found, real: fs.realpathSync(found) } : null;
}
// Codex gets no key of the user: not from the environment, not from the home folder.
function cleanEnv() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k === 'CODEX_API_KEY' || k === 'CODEX_HOME'
    || !/(TOKEN|SECRET|PASSW|CREDENTIAL|API_?KEY|PRIVATE)|^(CLAUDE|ANTHROPIC|AWS_|GH_|GITHUB_|SSH_|DOCKER_|KUBE|DATABASE_URL|PG)/i.test(k)));
  return { ...env, TMPDIR: TMP, GIT_CONFIG_GLOBAL: '/dev/null' };
}

// macOS: a wall around the whole program. Last matching line wins.
export function wall(copy, reads = []) {
  const q = (p) => `"${p.replace(/(["\\])/g, '\\$1')}"`;
  const sub = (...p) => p.map((x) => `(subpath ${q(x)})`).join(' ');
  const lit = (...p) => p.map((x) => `(literal ${q(x)})`).join(' ');
  const codexHome = process.env.CODEX_HOME || path.join(HOME, '.codex');
  const p = program(); const own = [];
  if (p) own.push(p.real.match(/^.*\/node_modules\/@openai\/codex(?=\/)/)?.[0] || path.dirname(p.real));
  if (process.execPath.startsWith(`${HOME}/`)) own.push(path.dirname(fs.realpathSync(process.execPath)));
  const up = new Set(); for (const d of [ROOM, codexHome, ...own, ...reads]) for (let x = path.dirname(d); x !== '/'; x = path.dirname(x)) up.add(x);
  return `(version 1)
(allow default)
(deny file-read* file-write* ${sub(HOME, '/Users/Shared', '/Volumes')})
(deny file-write* ${sub('/Applications', '/Library', '/opt', '/usr/local', '/private/tmp', '/private/var/tmp')})
(allow file-read-metadata ${lit(...up)})
(allow file-read* file-write* ${sub(codexHome)})
(deny file-read* ${sub(...['attachments', 'browser', 'archived_sessions', 'private-backups'].map((d) => path.join(codexHome, d)))})
(allow file-read* ${sub(ROOM, ...own, ...reads)})
(allow file-write* ${sub(copy, TMP)})
(deny file-write* ${sub(path.join(copy, '.git/hooks'))} ${lit(path.join(copy, '.git/config'))})
(deny file-write-unlink ${lit(path.join(copy, '.git'))})
(deny network-outbound (remote ip "localhost:*") ${lit('/private/var/run/docker.sock')})
(deny signal (target others))
(allow signal (target same-sandbox))
(deny appleevent-send)
(deny process-exec ${lit('/usr/bin/open', '/usr/bin/osascript', '/bin/launchctl', '/usr/bin/security', '/usr/bin/ssh', '/usr/bin/sudo', '/usr/sbin/screencapture')})
`;
}
const walled = () => process.platform === 'darwin' && fs.existsSync('/usr/bin/sandbox-exec');

// One talk with Codex's own server, over its standard input and output.
function server(cwd, profile, errors) {
  const p = program(); if (!p) die('Codex is not installed (https://developers.openai.com/codex/cli).');
  const args = [p.bin, 'app-server', '-c', 'mcp_servers={}', '-c', 'features.plugins=false', '--listen', 'stdio://'];
  if (profile) args.unshift('/usr/bin/sandbox-exec', '-f', profile);
  const child = spawn(args[0], args.slice(1), { cwd, env: cleanEnv(), stdio: ['pipe', 'pipe', errors] });
  const waiting = new Map(); const s = { child, on: () => {}, closed: false }; let id = 0;
  const end = () => { s.closed = true; for (const w of waiting.values()) w.no(new Error('Codex closed')); waiting.clear(); s.on({ method: 'closed' }); };
  child.on('error', end); child.on('close', end); child.stdin.on('error', () => {});
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let d; try { d = JSON.parse(line); } catch { return; }
    if (d.method && d.id !== undefined) { // it asks for a permission: always no, nobody watches
      child.stdin.write(`${JSON.stringify({ id: d.id, error: { code: -32000, message: 'not allowed in this task' } })}\n`); return;
    }
    if (d.method) { s.on(d); return; }
    const w = waiting.get(d.id); waiting.delete(d.id);
    if (w) { if (d.error) w.no(new Error(d.error.message || 'refused')); else w.yes(d.result); }
  });
  s.ask = (method, params) => new Promise((yes, no) => {
    if (s.closed) { no(new Error('Codex closed')); return; }
    id += 1; waiting.set(id, { yes, no }); child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
  });
  s.open = async () => { await s.ask('initialize', { clientInfo: { name: 'claude-sessions', title: 'claude-sessions', version: '1' } }); child.stdin.write('{"method":"initialized"}\n'); };
  return s;
}
const windows = (r) => ['primary', 'secondary'].map((k) => r?.rateLimits?.[k]).filter(Boolean)
  .map((w) => ({ used: w.usedPercent, hours: w.windowDurationMins ? Math.round(w.windowDurationMins / 60) : null, resets: w.resetsAt ? new Date(w.resetsAt * 1000).toISOString() : null }));
const say = (ws) => ws.map((w) => `${w.used} % used of the ${w.hours === 168 ? 'week' : w.hours ? `${w.hours} h` : 'limit'}${w.resets ? `, resets ${w.resets.slice(0, 16)}Z` : ''}`).join(' · ') || 'unknown';
const advice = (used) => (used < 70 ? 4 : used < 85 ? 2 : used < 95 ? 1 : 0);

async function check() {
  const p = program();
  if (!p) { console.log('Codex: NOT installed. https://developers.openai.com/codex/cli'); process.exitCode = 1; return; }
  const login = spawnSync(p.bin, ['login', 'status'], { encoding: 'utf8', env: cleanEnv() });
  console.log(`Codex: ${spawnSync(p.bin, ['--version'], { encoding: 'utf8', env: cleanEnv() }).stdout.trim()}`);
  if (login.status !== 0) { console.log('Sign-in: NO. The user runs: codex login'); process.exitCode = 1; return; }
  console.log('Sign-in: yes');
  console.log(`Wall: ${walled() ? 'own copy only; home, local ports, keys and other programs closed' : "Codex's own workspace sandbox (reads other files, writes only its copy)"}`);
  fs.mkdirSync(TMP, { recursive: true });
  const s = server(TMP, null, 'ignore');
  try {
    const ws = await Promise.race([s.open().then(() => s.ask('account/rateLimits/read', {})), sleep(20000).then(() => { throw new Error('no answer in 20 s'); })]).then(windows);
    const used = ws.length ? Math.max(...ws.map((w) => w.used)) : null;
    console.log(`Usage: ${say(ws)}`);
    if (used !== null) console.log(`Tasks at once: up to ${advice(used)}${advice(used) ? '' : ' (wait for the reset)'}`);
  } catch (e) { console.log(`Usage: unknown (${e.message})`); }
  s.child.kill();
  console.log(`Work room: ${short(ROOM)}`);
}

function copy(args) {
  const o = options(args); only(o, ['repo', 'ref', 'branch']);
  const name = okName(o._[0], 'copy'); const dir = path.join(COPIES, name);
  if (running().some((t) => t.copy === name)) die(`A task is running in ${name}.`);
  if (!fs.existsSync(dir)) {
    if (!o.repo) die('copy <copy> --repo <path>');
    fs.mkdirSync(COPIES, { recursive: true });
    must(spawnSync('git', ['clone', '-q', '--no-hardlinks', path.resolve(o.repo), dir], { encoding: 'utf8' }), 'clone');
    must(git(dir, 'remote', 'set-url', '--push', 'origin', 'no-push'), 'remote');
  } else if (o.repo && must(git(dir, 'remote', 'get-url', 'origin'), 'remote') !== path.resolve(o.repo)) die(`${name} is a copy of another repository.`);
  if (must(git(dir, 'status', '--porcelain'), 'status')) die(`${name} has changes that are not committed. Look at them first; nothing was touched.`);
  must(git(dir, 'fetch', '-q', 'origin', o.ref || 'HEAD'), 'fetch');
  const branch = o.branch || `codex/${name}-${new Date().toISOString().replace(/\D/g, '').slice(2, 14)}`;
  must(git(dir, 'checkout', '-q', '--no-track', '-b', branch, 'FETCH_HEAD'), 'branch');
  console.log(`${short(dir)} · ${branch} · ${must(git(dir, 'log', '--oneline', '-1'), 'log')}`);
}

// Only the runner writes state.json while a task runs; who owns the task is a file of its own.
const state = (task) => { const s = json(fileOf(task, 'state.json')); return s && { ...s, owner: read(fileOf(task, 'owner'))?.trim() || s.owner }; };
const save = (task, s) => { const f = fileOf(task, 'state.json'); fs.writeFileSync(`${f}.new`, `${JSON.stringify(s, null, 1)}\n`); fs.renameSync(`${f}.new`, f); };
const alive = (s) => { if (s.status !== 'running') return false; const r = spawnSync('ps', ['-o', 'command=', '-p', String(s.pid)], { encoding: 'utf8' }).stdout; return r.includes(`_run ${s.task}`); };
function all() {
  return (fs.existsSync(TASKS) ? fs.readdirSync(TASKS) : []).map(state).filter(Boolean)
    .map((s) => (s.status === 'running' && !alive(s) ? { ...state(s.task), ...(state(s.task).status === 'running' ? { status: 'lost' } : {}) } : s))
    .sort((a, b) => a.started.localeCompare(b.started));
}
const running = () => all().filter((s) => s.status === 'running');

// The brief = rules every task needs + rules of the project (.coordination/codex-rules.md) + the task.
function brief(file, root) {
  const task = read(file); if (!task?.trim()) die(`${file} is empty or missing`);
  const rules = read(path.join(root, '.coordination/codex-rules.md'));
  return `${read(path.join(KIT, 'templates/codex-task.md')).replaceAll('{{heavy}}', `sh ${path.join(ROOM, 'heavy.sh')}`)}\n${rules ? `PROJECT RULES\n${rules}\n` : ''}\nTASK\n${task}`;
}
function start(args, root) {
  const o = options(args, ['read'], ['dry-run']);
  only(o, ['copy', 'file', 'title', 'effort', 'model', 'read', 'hours', 'owner', 'continue', 'dry-run']);
  const task = okName(o._[0], 'task'); const dir = path.join(TASKS, task);
  if (fs.existsSync(dir)) die(`There is a task ${task} already. Take a new name; its answer stays.`);
  const before = o.continue ? state(o.continue) || die(`No task ${o.continue}`) : null;
  const name = okName(o.copy || before?.copy, '--copy'); const cwd = path.join(COPIES, name);
  if (!fs.existsSync(path.join(cwd, '.git'))) die(`No copy ${name}: first "codex copy ${name} --repo <path>"`);
  if (running().some((t) => t.copy === name)) die(`A task is running in ${name}. One task, one copy.`);
  if (!o.file) die('--file <task.md> is missing');
  const effort = o.effort || 'medium'; if (!EFFORTS.includes(effort)) die(`--effort: ${EFFORTS.join(', ')}`);
  const hours = Number(o.hours || 2); if (!(hours > 0 && hours <= 24)) die('--hours: up to 24');
  const text = brief(path.resolve(o.file), root);
  const reads = [...(config.codexRead || []), ...(o.read || [])].map((d) => fs.realpathSync(path.resolve(d)));
  if (o['dry-run']) { console.log(`${text}\n--- wall ---\n${walled() ? wall(cwd, reads) : 'workspace-write'}`); return; }
  fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(TMP, { recursive: true });
  fs.copyFileSync(path.join(KIT, 'templates/heavy.sh'), path.join(ROOM, 'heavy.sh'));
  fs.writeFileSync(path.join(dir, 'task.md'), text); fs.writeFileSync(path.join(dir, 'wall.sb'), wall(cwd, reads));
  const s = { task, copy: name, title: o.title || task, effort, model: o.model || config.codexModel || null, hours, owner: o.owner || null, thread: before?.thread || null,
    base: must(git(cwd, 'rev-parse', 'HEAD'), 'base'), branch: git(cwd, 'branch', '--show-current').stdout.trim(), started: new Date().toISOString(), status: 'running', pid: 0 };
  save(task, s);
  const out = fs.openSync(path.join(dir, 'log.txt'), 'a');
  const child = spawn(process.execPath, [ME, '_run', task], { cwd: ROOM, detached: true, stdio: ['ignore', out, out] });
  // The runner waits for its own number before it writes, so the two never write at once.
  save(task, { ...s, pid: child.pid }); child.unref();
  console.log(`${task} started in ${name} (${effort}). Wait: codex wait ${task} · Read: codex answer ${task}`);
}

async function run(task) {
  let s; for (let i = 0; i < 100; i++) { s = state(task); if (s?.pid === process.pid) break; await sleep(50); }
  const dir = path.dirname(fileOf(task, 'x')); const cwd = path.join(COPIES, s.copy); const box = walled();
  const c = server(cwd, box ? path.join(dir, 'wall.sb') : null, fs.openSync(path.join(dir, 'log.txt'), 'a'));
  const journal = fs.createWriteStream(path.join(dir, 'journal.jsonl')); let last = ''; let finish;
  const done = new Promise((r) => { finish = r; });
  c.on = (d) => {
    if (!/delta/i.test(d.method)) journal.write(`${JSON.stringify(d)}\n`);
    if (d.method === 'item/completed' && d.params?.item?.type === 'agentMessage') last = d.params.item.text;
    if (d.method === 'turn/completed') finish(d.params?.turn?.status || 'completed');
    if (d.method === 'closed') finish('failed');
  };
  process.on('SIGTERM', () => finish('stopped'));
  let status; let error = null; let limits = null;
  try {
    await c.open();
    const how = { cwd, approvalPolicy: 'never', sandbox: box ? 'danger-full-access' : 'workspace-write', ...(s.model ? { model: s.model } : {}) };
    const t = s.thread ? await c.ask('thread/resume', { threadId: s.thread, ...how }) : await c.ask('thread/start', { ...how, ephemeral: false });
    s.thread = t.thread.id; s.model = t.model || s.model; save(task, s);
    await c.ask('thread/name/set', { threadId: s.thread, name: s.title }).catch(() => {});
    await c.ask('turn/start', { threadId: s.thread, effort: s.effort, input: [{ type: 'text', text: read(path.join(dir, 'task.md')) }] });
    status = await Promise.race([done, sleep(s.hours * 3600e3).then(() => 'timeout')]);
    limits = await Promise.race([c.ask('account/rateLimits/read', {}).then(windows), sleep(5000)]).catch(() => null);
  } catch (e) { status = 'failed'; error = e.message; }
  fs.writeFileSync(path.join(dir, 'answer.md'), `${last}\n`);
  save(task, { ...s, status: status === 'completed' ? 'done' : status, error, limits: limits || null, ended: new Date().toISOString() });
  c.child.kill(); setTimeout(() => process.exit(), 1500).unref();
}

function status(args) {
  const o = options(args, [], ['json', 'all']); only(o, ['json', 'all']);
  let rows = all(); if (o.json) { console.log(JSON.stringify(rows, null, 1)); return; }
  const left = rows.length; if (!o.all) rows = rows.filter((r, i) => r.status === 'running' || i >= left - 8);
  if (!rows.length) { console.log('No Codex tasks.'); return; }
  console.log('| Task | State | Minutes | Copy, branch | Owner |\n|---|---|---|---|---|');
  for (const r of rows) console.log(`| ${r.task}${r.title === r.task ? '' : `: ${r.title}`} | ${r.status} | ${Math.round((Date.parse(r.ended || new Date()) - Date.parse(r.started)) / 60000)} | ${r.copy}, ${r.branch} | ${r.owner || ''} |`);
}
async function wait(args) {
  const o = options(args, [], ['all']); only(o, ['all']); if (!o._.length) die('wait <task>..');
  for (const t of o._) if (!state(t)) die(`No task ${t}`);
  for (;;) {
    const now = all().filter((s) => o._.includes(s.task)); const ended = now.filter((s) => s.status !== 'running');
    if (o.all ? ended.length === now.length : ended.length) { console.log(ended.map((s) => `${s.task}: ${s.status}`).join('\n')); return; }
    await sleep(3000);
  }
}
function answer(args) {
  const s = all().find((x) => x.task === args[0]) || die(`No task ${args[0] || ''}`); const dir = path.join(COPIES, s.copy);
  console.log(`${s.task}: ${s.status}${s.error ? ` (${s.error})` : ''}${s.limits ? ` · ${say(s.limits)}` : ''}\n\n${(read(fileOf(s.task, 'answer.md')) || '(no answer yet)').trim()}\n`);
  const log = git(dir, 'log', '--oneline', `${s.base}..${s.branch}`).stdout.trim();
  console.log(log ? `Commits:\n${log}\n\n${git(dir, 'diff', '--stat', s.base, s.branch).stdout.trim().split('\n').slice(-15).join('\n')}\n\nBring them: git fetch ${dir} ${s.branch}` : 'No commits.');
  const dirty = git(dir, 'status', '--porcelain').stdout.trim(); if (dirty) console.log(`NOT committed:\n${dirty.split('\n').slice(0, 15).join('\n')}`);
  if (s.status !== 'done') process.exitCode = 1;
}
function stop(args) {
  const s = all().find((x) => x.task === args[0]) || die(`No task ${args[0] || ''}`);
  if (s.status !== 'running') { console.log(`${s.task}: ${s.status} already`); return; }
  process.kill(s.pid, 'SIGTERM'); console.log(`${s.task} stops. Its commits and files stay in ${s.copy}.`);
}
function take(args) {
  const o = options(args); only(o, ['owner']); if (!o.owner || !o._.length) die('take <task>.. --owner <session>');
  for (const t of o._) { if (!state(t)) die(`No task ${t}`); fs.writeFileSync(fileOf(t, 'owner'), `${o.owner}\n`); console.log(`${t}: ${o.owner}`); }
}

export async function codex(args, root) {
  const [cmd, ...rest] = args;
  const does = { check, copy, start: (a) => start(a, root), status, wait, answer, stop, take };
  if (!does[cmd]) die('usage: claude-sessions codex check | copy | start | status | wait | answer | stop | take   (see the work-with-codex skill)', 2);
  await does[cmd](rest);
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(ME) && process.argv[2] === '_run') await run(process.argv[3]);
