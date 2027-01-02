#!/usr/bin/env node
// claude-sessions: one command line for the kit. Node only, no dependencies.
//   resume-all <account> [role ...] [--dry-run] [--bypass|--no-bypass] [--include-main] [--codex|--no-codex]
//   install [--bypass-permissions] [--codex] [--codex-room=<folder>]
//                                      put this version into every account (~/.claude, ~/.claude-N)
//   resume-all here [role ...] [--fresh]   the same folder after /login with another account
//   codex ...                          give work to Codex (see codex.mjs)
//   burn | report | tune | live        where the usage goes, the hourly report, the settings (see README)
//   version [--json]                   the version each account really has; exit 1 when they differ
// Workspace root: $CLAUDE_SESSIONS_ROOT, else the nearest parent of the current folder with .coordination/.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tune, live } from './tune.mjs';
import { codex, ROOM } from './codex.mjs';
import { HOME, accountDir, bare, sessionFolders, show } from './session-folders.mjs';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STORE = path.join(HOME, '.claude-sessions');
const SKILLS = ['list-sessions', 'resume-session', 'resume-all-sessions', 'save-usage', 'work-with-codex'];
const AGENTS = ['lookup', 'builder', 'checker', 'designer'];
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const json = (p) => { try { return JSON.parse(read(p)); } catch { return null; } };
const die = (m, code = 1) => { console.error(m); process.exit(code); };
const version = (dir) => (read(path.join(dir, 'VERSION')) || '').trim() || null;

// "claude0", "claude-0" and "~/.claude-0" are one account; "claude" is ~/.claude.
const label = (dir) => path.basename(dir).replace(/^\./, '').replace(/^claude-(\d+)$/, 'claude$1');
const accounts = () => fs.readdirSync(HOME)
  .filter((d) => /^\.claude(-\d+)?$/.test(d) && fs.statSync(path.join(HOME, d), { throwIfNoEntry: false })?.isDirectory())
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
    const cells = line.split('|').map((c) => c.replace(/`/g, '').trim()).map(bare);
    const name = cells.find((c) => c === src || c.startsWith(`${src}-`)) || resume;
    if (!rows.some((r) => r.name === name)) rows.push({ name, resume });
  }
  return rows.length ? rows : null;
}
// ---- resume-all ----
function resumeAll(args) {
  const flags = new Set(args.filter((a) => a.startsWith('--')));
  const known = ['--dry-run', '--bypass', '--no-bypass', '--include-main', '--codex', '--no-codex', '--fresh'];
  for (const f of flags) if (!known.includes(f)) die(`unknown option ${f}`);
  const [srcArg, ...roles] = args.filter((a) => !a.startsWith('--'));
  if (!srcArg) die('usage: resume-all <account>|here [role ...] [--dry-run] [--bypass|--no-bypass] [--codex|--no-codex] [--include-main] [--fresh]');
  const withCodex = flags.has('--no-codex') ? false : flags.has('--codex') || (json(path.join(STORE, 'config.json')) || {}).codex === true;
  const helper = withCodex ? ` Codex helps with the work: use the work-with-codex skill (claude-sessions codex status shows what it does now, its work room is ${ROOM}).` : '';
  if (srcArg === 'here') { resumeHere(roles, flags, helper); return; }
  if (flags.has('--fresh')) die('--fresh goes with "here" only: another account always starts from the handoff files');
  const src = srcArg.replace(/^claude-(\d+)$/, 'claude$1');
  if (!/^claude[A-Za-z0-9._-]*$/.test(src)) die(`"${srcArg}" is not an account name (claude0, claude-3, claude)`);
  const root = workspace();
  const dir = path.resolve(process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude'));
  const me = label(dir);
  if (me === src) die(`You are in ${src} itself. Open Claude Code in the account the sessions should move to and run it there. Same folder, other sign-in? Then: resume-all here`);
  const config = json(path.join(STORE, 'config.json')) || {};
  const bypass = flags.has('--no-bypass') ? false : flags.has('--bypass') || config.bypassPermissions === true;

  let origin = 'paused list';
  let rows = fromPausedList(root, src);
  const folders = sessionFolders(src);
  const named = [...folders.keys()].filter((n) => n === src || n.startsWith(`${src}-`));
  if (!rows && named.length) { rows = named.sort().map((name) => ({ name, resume: name })); origin = 'transcripts of the last 14 days'; }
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

  const mine = sessionFolders(me);
  const wasIn = (r) => (folders.get(r.name) || folders.get(r.resume))?.cwd || null;
  const role = (r) => (r.name === src ? 'main' : r.name.slice(r.name.startsWith(`${src}-`) ? src.length + 1 : 0));
  const unknown = roles.filter((x) => !rows.some((r) => role(r) === x || r.name === x));
  if (unknown.length) die(`Not in the list of ${src}: ${unknown.join(', ')}. Known: ${rows.map((r) => show(role(r), wasIn(r))).join(', ')}`);
  const out = [];
  for (const r of rows) {
    const what = role(r);
    if (roles.length && !roles.includes(what) && !roles.includes(r.name)) continue;
    const name = `${me}-${what}`;
    const was = wasIn(r) || root;
    const gone = !fs.existsSync(was);
    const cwd = gone ? root : was;
    const push = (state, dir = cwd) => out.push([show(r.name, wasIn(r)), show(name, dir), gone ? `${state} (the old folder is gone)` : state, name]);
    if (what === 'main' && !flags.has('--include-main') && !roles.includes('main')) { const main = me === name ? name : `${me}-main`; out.push([show(r.name, wasIn(r)), show(main, mine.get(main)?.cwd || process.cwd()), `this session: /resume-session ${r.resume}`, main]); continue; }
    if (isRunning(name)) {
      const now = mine.get(name)?.cwd || null;
      push(now && now !== cwd ? 'runs already, but NOT in the folder of the old session: close it and run this again' : 'runs already', now); continue;
    }
    if (!trusted(cwd)) { push(`FAILED: folder not trusted in ${me} yet: open Claude Code there once and accept it, then run this again`); continue; }
    if (dry) { push('would start'); continue; }
    const prompt = `You are ${name}. Use the resume-session skill for ${r.resume} (its old session name: ${show(r.name, wasIn(r))}). The user moved all sessions of ${src} to this account, so ${r.name} counts as handed over even if its process is still alive. ${cwd === root ? '' : `You work in ${cwd}, as the old session did: follow the instructions of that folder. The handoff files (.coordination/) are in ${root}. `}Always write a session as: name (its folder). Then tell ${me}-main in one line what you took over and your next step.${helper}`;
    const cmd = ['claude', ...(bypass ? ['--dangerously-skip-permissions'] : []), '--name', name, '--remote-control', name, prompt];
    const res = spawnSync('screen', ['-dmS', name, ...cmd], { cwd, env, encoding: 'utf8' });
    push(res.status === 0 ? 'started' : `FAILED: ${(res.stderr || res.stdout || res.error || '').toString().trim().slice(0, 120)}`);
    spawnSync('sleep', [process.env.CLAUDE_SESSIONS_PAUSE || '6']);
  }
  if (!dry) {
    const now = spawnSync('screen', ['-ls'], { env, encoding: 'utf8' }).stdout;
    for (const o of out) if (o[2].startsWith('started') && !now.includes(`.${o[3]}\t`)) o[2] = 'FAILED: ended at once (try it by hand to see why)';
  }
  console.log(`claude-sessions ${version(KIT)} · ${src} -> ${me} · from the ${origin} · bypass permissions ${bypass ? 'ON' : 'OFF'} · Remote Control ON · Codex ${withCodex ? 'ON' : 'OFF'}\n`);
  console.log('| Old session (folder) | New session (folder) | State |\n|---|---|---|');
  out.forEach((o) => console.log(`| ${o.slice(0, 3).join(' | ')} |`));
  console.log('\nLook into one: screen -r <new session> (leave with Ctrl-A, then D).');
  if (out.some((o) => o[2].startsWith('FAILED'))) process.exitCode = 1;
}

// ---- the same folder, another sign-in (/login) ----
// Running sessions keep the old sign-in until they start again. Their conversations stay in this folder, so they go on
// where they were; --fresh starts them from the handoff files instead (a small context, cheaper on the new account).
function resumeHere(roles, flags, helper) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k === 'CLAUDE_CONFIG_DIR' || !/^CLAUDE/.test(k)));
  const ask = (...a) => spawnSync('claude', a, { encoding: 'utf8', env });
  let list; try { list = JSON.parse(ask('agents', '--json', '--all').stdout); } catch { die('"claude agents --json" gave no list: update Claude Code.'); }
  const rows = list.filter((s) => s.kind === 'background' && s.name && s.id);
  const unknown = roles.filter((r) => !rows.some((s) => s.name === r || s.id === r));
  if (unknown.length) die(`Not a background session: ${unknown.join(', ')}. Known: ${rows.map((s) => show(s.name, s.cwd)).join(', ') || 'none'}`);
  const dry = flags.has('--dry-run'); const fresh = flags.has('--fresh');
  console.log('| Session (folder) | State |\n|---|---|');
  for (const s of rows) {
    if (roles.length ? !roles.includes(s.name) && !roles.includes(s.id) : !s.pid && !['working', 'blocked'].includes(s.state)) continue;
    let state = fresh ? 'would start from its handoff' : 'would start again with its conversation';
    if (!dry) {
      const first = fresh ? ask('stop', s.id) : ask('respawn', s.id);
      let ok = first.status === 0; let why = first.stderr || first.stdout;
      if (ok && fresh) {
        const mode = flags.has('--bypass') ? ['--dangerously-skip-permissions'] : [];
        const r = spawnSync('claude', ['--bg', ...mode, '--name', s.name, `You are ${s.name}. Your earlier conversation was stopped because the user changed the account. Read your own handoff and session files in .coordination/, check the live state, and go on with the next step.${helper}`], { cwd: fs.existsSync(s.cwd) ? s.cwd : process.cwd(), env, encoding: 'utf8' });
        ok = r.status === 0; why = r.stderr || r.stdout;
      }
      state = ok ? (fresh ? 'started from its handoff' : 'started again with its conversation') : `FAILED: ${(why || '').trim().slice(0, 120)}`;
      if (!ok) process.exitCode = 1;
    }
    console.log(`| ${show(s.name, s.cwd)} | ${state} |`);
  }
  for (const s of list.filter((x) => x.kind === 'interactive')) console.log(`| ${show(s.name || s.sessionId, s.cwd)} | a window of the user: type /login in it, it goes on there |`);
  if (helper) console.log(`\nCodex ON:${helper}`);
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
  for (const a of args) if (!['--bypass-permissions', '--codex', '--no-codex'].includes(a) && !/^--codex-room=\/./.test(a)) die(`unknown option ${a}`);
  const v = version(KIT);
  const dest = path.join(STORE, 'versions', v);
  if (fs.realpathSync(KIT) !== (fs.existsSync(dest) ? fs.realpathSync(dest) : null)) {
    fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(dest, { recursive: true });
    for (const f of ['VERSION', 'LICENSE', 'README.md', 'bin', 'skills', 'agents', 'templates']) fs.cpSync(path.join(KIT, f), path.join(dest, f), { recursive: true });
  }
  const current = path.join(STORE, 'current');
  fs.rmSync(`${current}.new`, { force: true });
  fs.symlinkSync(dest, `${current}.new`);
  fs.renameSync(`${current}.new`, current);
  const cfgPath = path.join(STORE, 'config.json');
  const cfg = json(cfgPath) || {};
  if (args.includes('--bypass-permissions')) cfg.bypassPermissions = true;
  if (args.includes('--codex')) cfg.codex = true;
  if (args.includes('--no-codex')) cfg.codex = false;
  const room = args.find((a) => a.startsWith('--codex-room=')); if (room) cfg.codexRoom = room.slice(13);
  // The kit's own clone has a .coordination too, but it is not where the sessions work.
  const ws = workspace(); if (fs.existsSync(path.join(ws, '.coordination')) && fs.realpathSync(ws) !== fs.realpathSync(KIT)) cfg.workspace = ws;
  fs.writeFileSync(cfgPath, `${JSON.stringify(cfg, null, 2)}\n`);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  // One broken account must not keep the others from the update.
  for (const acc of accounts()) try {
    const skills = path.join(acc, 'skills'); fs.mkdirSync(skills, { recursive: true });
    for (const s of SKILLS) {
      const link = path.join(skills, s); const to = path.join(current, 'skills', s);
      const st = fs.lstatSync(link, { throwIfNoEntry: false });
      if (st?.isSymbolicLink()) fs.unlinkSync(link);
      else if (st) { const keep = path.join(STORE, 'replaced', stamp, label(acc)); fs.mkdirSync(keep, { recursive: true }); fs.renameSync(link, path.join(keep, s)); console.error(`${label(acc)}: your own skill "${s}" was moved to ${keep}`); }
      fs.symlinkSync(to, link);
    }
    // Agent names are common words: a file of the user's own stays, ours is not forced in.
    const agents = path.join(acc, 'agents'); fs.mkdirSync(agents, { recursive: true });
    for (const a of AGENTS) {
      const link = path.join(agents, `${a}.md`); const st = fs.lstatSync(link, { throwIfNoEntry: false });
      if (st && !(st.isSymbolicLink() && fs.readlinkSync(link).startsWith(STORE))) { console.error(`${label(acc)}: your own agent "${a}" was kept`); continue; }
      if (st) fs.unlinkSync(link);
      fs.symlinkSync(path.join(current, 'agents', `${a}.md`), link);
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
  } catch (e) { console.error(`${label(acc)}: NOT updated: ${e.message}`); }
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
    const own = [];
    for (const a of AGENTS) {
      const p = path.join(acc, 'agents', `${a}.md`); const st = fs.lstatSync(p, { throwIfNoEntry: false });
      if (!st) miss.push(`agent ${a} missing`);
      else if (!(st.isSymbolicLink() && fs.readlinkSync(p).startsWith(STORE))) own.push(a);
      else if (!fs.existsSync(p)) miss.push(`agent ${a} missing`);
    }
    return { account: label(acc), version: v || 'none', state: miss.length ? miss.join(', ') : 'same', own };
  });
  const same = rows.length > 0 && rows.every((r) => r.state === 'same' && r.version === latest);
  if (args.includes('--json')) console.log(JSON.stringify({ version: latest, same, accounts: rows }, null, 1));
  else {
    console.log(`claude-sessions ${latest}\n\n| Account | Version | Files |\n|---|---|---|`);
    rows.forEach((r) => console.log(`| ${r.account} | ${r.version} | ${r.state}${r.own.length ? ` (own agent: ${r.own.join(', ')})` : ''} |`));
    console.log(same ? `\nAll ${rows.length} accounts have ${latest}.` : '\nNOT the same everywhere: run "claude-sessions install".');
  }
  process.exitCode = same ? 0 : 1;
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'resume-all') resumeAll(rest);
else if (cmd === 'install') install(rest);
else if (cmd === 'codex') await codex(rest, workspace());
else if (cmd === 'tune') tune(rest);
else if (cmd === 'live') live(rest);
else if (cmd === 'burn' || cmd === 'report') process.exitCode = spawnSync(process.execPath, [path.join(KIT, 'bin', `${cmd}.mjs`), ...rest], { stdio: 'inherit' }).status ?? 1;
else if (cmd === 'version' || cmd === '--version') showVersion(rest);
else die('usage: claude-sessions resume-all <account>|here [role ...] [--dry-run] | install [--bypass-permissions] [--codex] | codex <command> | version [--json] | burn [account] | report | tune <account|all> | live <account>', 2);
