#!/usr/bin/env node
// claude-sessions: one command line for the kit. Node only, no dependencies.
//   resume-all <account> [role ...] [--dry-run] [--bypass|--no-bypass] [--include-main]
//   install [--bypass-permissions]     put this version into every account (~/.claude, ~/.claude-N)
//   version [--json]                   the version each account really has; exit 1 when they differ
// Workspace root: $CLAUDE_SESSIONS_ROOT, else the nearest parent of the current folder with .coordination/.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HOME = process.env.CLAUDE_SESSIONS_HOME || os.homedir();
const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STORE = path.join(HOME, '.claude-sessions');
const SKILLS = ['list-sessions', 'resume-session', 'resume-all-sessions'];
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const json = (p) => { try { return JSON.parse(read(p)); } catch { return null; } };
const die = (m, code = 1) => { console.error(m); process.exit(code); };
const version = (dir) => (read(path.join(dir, 'VERSION')) || '').trim() || null;

// "claude0", "claude-0" and "~/.claude-0" are one account; "claude" is ~/.claude.
const label = (dir) => path.basename(dir).replace(/^\./, '').replace(/^claude-(\d+)$/, 'claude$1');
function accountDir(name) {
  const n = name.replace(/^claude-?(\d+)$/, 'claude-$1');
  return [`.${n}`, `.${name}`].map((d) => path.join(HOME, d)).find((d) => fs.existsSync(d)) || path.join(HOME, `.${n}`);
}
const accounts = () => fs.readdirSync(HOME)
  .filter((d) => /^\.claude(-\d+)?$/.test(d) && fs.statSync(path.join(HOME, d)).isDirectory())
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map((d) => path.join(HOME, d));

function workspace() {
  if (process.env.CLAUDE_SESSIONS_ROOT) return path.resolve(process.env.CLAUDE_SESSIONS_ROOT);
  for (let d = process.cwd(); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.coordination'))) return d;
    if (d === path.dirname(d)) return json(path.join(STORE, 'config.json'))?.workspace || process.cwd();
  }
}

// ---- which sessions did the old account have? ----
function fromPausedList(root, src) {
  const dir = path.join(root, '.coordination/sessions/paused');
  const text = [src, src.replace(/(\d+)$/, '-$1')].map((n) => read(path.join(dir, `${n}.md`))).find(Boolean);
  if (!text) return null;
  const rows = [];
  for (const line of text.split('\n')) {
    if (!/^\s*\|/.test(line)) continue;
    const resume = line.match(/\/resume-session\s+([A-Za-z0-9._-]+)/)?.[1];
    if (!resume) continue;
    const cells = line.split('|').map((c) => c.replace(/`/g, '').trim());
    const name = cells.find((c) => c === src || c.startsWith(`${src}-`)) || resume;
    if (!rows.some((r) => r.name === name)) rows.push({ name, resume });
  }
  return rows.length ? rows : null;
}
const slugOf = (dir) => dir.replace(/[^A-Za-z0-9]/g, '-');
// Every named session of the account in ANY folder: name -> the folder it was started in (newest transcript wins).
// Claude Code keeps transcripts per start folder, so a session of another repository is not under the workspace.
function sessionFolders(src) {
  const base = path.join(accountDir(src), 'projects');
  const since = Date.now() - 14 * 86400e3;
  const seen = new Map();
  for (const d of fs.existsSync(base) ? fs.readdirSync(base, { withFileTypes: true }) : []) {
    if (!d.isDirectory()) continue;
    for (const f of fs.readdirSync(path.join(base, d.name)).filter((x) => x.endsWith('.jsonl'))) {
      const p = path.join(base, d.name, f);
      const { mtimeMs: m, size } = fs.statSync(p);
      if (m < since) continue;
      const fd = fs.openSync(p, 'r'); const buf = Buffer.alloc(262144);
      const part = (at) => buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, at)).toString();
      const head = part(0); const tail = size > buf.length ? part(size - buf.length) : head; fs.closeSync(fd);
      // A renamed session counts under its last name.
      const titles = (t) => [...t.matchAll(/"type":"custom-title","customTitle":"([A-Za-z0-9._-]+)"/g)].map((x) => x[1]);
      const name = titles(tail).pop() || titles(head).pop();
      if (!name || (name !== src && !name.startsWith(`${src}-`)) || (seen.get(name)?.m || 0) >= m) continue;
      // The start folder is the one the transcript folder is named after; a later "cd" must not win.
      const cwds = [...`${head}\n${tail}`.matchAll(/"cwd":("(?:[^"\\]|\\.)*")/g)].map((x) => { try { return JSON.parse(x[1]); } catch { return null; } }).filter(Boolean);
      seen.set(name, { m, cwd: cwds.find((c) => slugOf(c) === d.name) || null });
    }
  }
  return seen;
}

// ---- resume-all ----
function resumeAll(args) {
  const flags = new Set(args.filter((a) => a.startsWith('--')));
  const known = ['--dry-run', '--bypass', '--no-bypass', '--include-main'];
  for (const f of flags) if (!known.includes(f)) die(`unknown option ${f}`);
  const [srcArg, ...roles] = args.filter((a) => !a.startsWith('--'));
  if (!srcArg) die('usage: resume-all <account> [role ...] [--dry-run] [--bypass|--no-bypass] [--include-main]');
  const src = srcArg.replace(/^claude-(\d+)$/, 'claude$1');
  if (!/^claude[A-Za-z0-9._-]*$/.test(src)) die(`"${srcArg}" is not an account name (claude0, claude-3, claude)`);
  const root = workspace();
  const dir = path.resolve(process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude'));
  const me = label(dir);
  if (me === src) die(`You are in ${src} itself. Open Claude Code in the account the sessions should move to and run it there.`);
  const config = json(path.join(STORE, 'config.json')) || {};
  const bypass = flags.has('--no-bypass') ? false : flags.has('--bypass') || config.bypassPermissions === true;

  let origin = 'paused list';
  let rows = fromPausedList(root, src);
  const folders = sessionFolders(src);
  if (!rows && folders.size) { rows = [...folders.keys()].sort().map((name) => ({ name, resume: name })); origin = 'transcripts of the last 14 days'; }
  if (!rows) die(`No sessions of ${src} found for ${root}: no .coordination/sessions/paused/${src}.md and no named transcripts.`);

  // A detached session must never wait at a question nobody sees.
  const state = json(path.join(dir, '.claude.json'));
  const settings = json(path.join(dir, 'settings.json')) || {};
  const problems = [];
  if (!state?.oauthAccount) problems.push(`${dir} is not signed in: open Claude Code there once and sign in.`);
  const trusted = (d) => state?.projects?.[d]?.hasTrustDialogAccepted === true;
  if (!trusted(root)) problems.push(`the folder ${root} is not trusted in ${me} yet: open Claude Code there once and accept it.`);
  if (bypass && settings.skipDangerousModePermissionPrompt !== true) problems.push(`bypass permissions was never accepted in ${me}: run "claude-sessions install --bypass-permissions" or accept it once.`);
  if (spawnSync('which', ['screen']).status !== 0) problems.push('"screen" is not installed.');
  const dry = flags.has('--dry-run');
  if (problems.length) { problems.forEach((p) => console.error(`STOP: ${p}`)); if (!dry) process.exit(1); }

  const running = spawnSync('ps', ['-Ao', 'command'], { encoding: 'utf8', maxBuffer: 1 << 26 }).stdout;
  const isRunning = (name) => running.split('\n').some((l) => new RegExp(`--name[= ]${name.replace(/[.]/g, '\\.')}(\\s|$)`).test(l));
  // The new sessions must not inherit this session's own identity.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CLAUDE/.test(k)));
  env.CLAUDE_CONFIG_DIR = dir;
  env.CLAUDE_SESSIONS_ROOT = root; // a session in another folder still finds the handoffs

  const role = (r) => (r.name === src ? 'main' : r.name.slice(r.name.startsWith(`${src}-`) ? src.length + 1 : 0));
  const unknown = roles.filter((x) => !rows.some((r) => role(r) === x || r.name === x));
  if (unknown.length) die(`Not in the list of ${src}: ${unknown.join(', ')}. Known: ${rows.map(role).join(', ')}`);
  const out = [];
  for (const r of rows) {
    const what = role(r);
    if (roles.length && !roles.includes(what) && !roles.includes(r.name)) continue;
    const name = `${me}-${what}`;
    const was = (folders.get(r.name) || folders.get(r.resume))?.cwd || root;
    const gone = !fs.existsSync(was);
    const cwd = gone ? root : was;
    const push = (state) => out.push([r.name, name, cwd, gone ? `${state} (its folder ${was} is gone)` : state]);
    if (what === 'main' && !flags.has('--include-main') && !roles.includes('main')) { out.push([r.name, me === name ? name : `${me}-main`, process.cwd(), `this session: /resume-session ${r.resume}`]); continue; }
    if (isRunning(name)) { push('runs already'); continue; }
    if (!trusted(cwd)) { push(`FAILED: folder not trusted in ${me} yet: open Claude Code there once and accept it, then run this again`); continue; }
    if (dry) { push('would start'); continue; }
    const prompt = `You are ${name}. Use the resume-session skill for ${r.resume} (its old session name: ${r.name}). The user moved all sessions of ${src} to this account, so ${r.name} counts as handed over even if its process is still alive. ${cwd === root ? '' : `You work in ${cwd}, as the old session did: follow the instructions of that folder. The handoff files (.coordination/) are in ${root}. `}Then tell ${me}-main in one line what you took over and your next step.`;
    const cmd = ['claude', ...(bypass ? ['--dangerously-skip-permissions'] : []), '--name', name, '--remote-control', name, prompt];
    const res = spawnSync('screen', ['-dmS', name, ...cmd], { cwd, env, encoding: 'utf8' });
    push(res.status === 0 ? 'started' : `FAILED: ${(res.stderr || res.stdout || res.error || '').toString().trim().slice(0, 120)}`);
    spawnSync('sleep', [process.env.CLAUDE_SESSIONS_PAUSE || '6']);
  }
  if (!dry) {
    const now = spawnSync('screen', ['-ls'], { env, encoding: 'utf8' }).stdout;
    for (const o of out) if (o[3].startsWith('started') && !now.includes(`.${o[1]}\t`)) o[3] = 'FAILED: ended at once (try it by hand to see why)';
  }
  console.log(`claude-sessions ${version(KIT)} · ${src} -> ${me} · from the ${origin} · bypass permissions ${bypass ? 'ON' : 'OFF'} · Remote Control ON\n`);
  console.log('| Old session | New session | Folder | State |\n|---|---|---|---|');
  out.forEach((o) => console.log(`| ${o.join(' | ')} |`));
  console.log('\nLook into one: screen -r <new session> (leave with Ctrl-A, then D).');
  if (out.some((o) => o[3].startsWith('FAILED'))) process.exitCode = 1;
}

// ---- install and version ----
const hashDir = (dir) => {
  const h = crypto.createHash('sha256');
  const walk = (d, rel) => fs.readdirSync(d).sort().forEach((f) => {
    const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) walk(p, `${rel}${f}/`); else h.update(`${rel}${f}\0`).update(fs.readFileSync(p));
  });
  walk(dir, ''); return h.digest('hex').slice(0, 12);
};
function install(args) {
  for (const a of args) if (a !== '--bypass-permissions') die(`unknown option ${a}`);
  const v = version(KIT);
  const dest = path.join(STORE, 'versions', v);
  if (fs.realpathSync(KIT) !== (fs.existsSync(dest) ? fs.realpathSync(dest) : null)) {
    fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(dest, { recursive: true });
    for (const f of ['VERSION', 'LICENSE', 'README.md', 'bin', 'skills', 'templates']) fs.cpSync(path.join(KIT, f), path.join(dest, f), { recursive: true });
  }
  const current = path.join(STORE, 'current');
  fs.rmSync(`${current}.new`, { force: true });
  fs.symlinkSync(dest, `${current}.new`);
  fs.renameSync(`${current}.new`, current);
  const cfgPath = path.join(STORE, 'config.json');
  const cfg = json(cfgPath) || {};
  if (args.includes('--bypass-permissions')) cfg.bypassPermissions = true;
  const ws = workspace(); if (fs.existsSync(path.join(ws, '.coordination'))) cfg.workspace = ws;
  fs.writeFileSync(cfgPath, `${JSON.stringify(cfg, null, 2)}\n`);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (const acc of accounts()) {
    const skills = path.join(acc, 'skills'); fs.mkdirSync(skills, { recursive: true });
    for (const s of SKILLS) {
      const link = path.join(skills, s); const to = path.join(current, 'skills', s);
      const st = fs.lstatSync(link, { throwIfNoEntry: false });
      if (st?.isSymbolicLink()) fs.unlinkSync(link);
      else if (st) { const keep = path.join(STORE, 'replaced', stamp, label(acc)); fs.mkdirSync(keep, { recursive: true }); fs.renameSync(link, path.join(keep, s)); }
      fs.symlinkSync(to, link);
    }
    if (args.includes('--bypass-permissions')) {
      const p = path.join(acc, 'settings.json'); const raw = read(p); const set = raw ? json(p) : {};
      if (!set) { console.error(`${label(acc)}: settings.json is not valid JSON, left alone`); continue; }
      if (set.skipDangerousModePermissionPrompt !== true || set.permissions?.defaultMode !== 'bypassPermissions') {
        if (raw) fs.writeFileSync(`${p}.bak-${stamp}`, raw);
        set.permissions = { ...set.permissions, defaultMode: 'bypassPermissions' }; set.skipDangerousModePermissionPrompt = true;
        fs.writeFileSync(p, `${JSON.stringify(set, null, 2)}\n`);
      }
    }
  }
  return showVersion([]);
}
function showVersion(args) {
  const cur = path.join(STORE, 'current');
  const latest = version(cur) || version(KIT);
  const want = Object.fromEntries(SKILLS.map((s) => [s, fs.existsSync(path.join(cur, 'skills', s)) ? hashDir(path.join(cur, 'skills', s)) : null]));
  const rows = accounts().map((acc) => {
    const miss = []; let v = null;
    for (const s of SKILLS) {
      const p = path.join(acc, 'skills', s);
      if (!fs.existsSync(p)) { miss.push(`${s} missing`); continue; }
      v = version(path.resolve(fs.realpathSync(p), '../..')) || v;
      if (hashDir(p) !== want[s]) miss.push(`${s} differs`);
    }
    return { account: label(acc), version: v || 'none', state: miss.length ? miss.join(', ') : 'same' };
  });
  const same = rows.length > 0 && rows.every((r) => r.state === 'same' && r.version === latest);
  if (args.includes('--json')) console.log(JSON.stringify({ version: latest, same, accounts: rows }, null, 1));
  else {
    console.log(`claude-sessions ${latest}\n\n| Account | Version | Files |\n|---|---|---|`);
    rows.forEach((r) => console.log(`| ${r.account} | ${r.version} | ${r.state} |`));
    console.log(same ? `\nAll ${rows.length} accounts have ${latest}.` : '\nNOT the same everywhere: run "claude-sessions install".');
  }
  process.exitCode = same ? 0 : 1;
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'resume-all') resumeAll(rest);
else if (cmd === 'install') install(rest);
else if (cmd === 'version' || cmd === '--version') showVersion(rest);
else die('usage: claude-sessions resume-all <account> [role ...] [--dry-run] | install [--bypass-permissions] | version [--json]', 2);
