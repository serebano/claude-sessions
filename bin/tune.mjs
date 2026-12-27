// tune: the settings that decide how fast an account's usage goes, for all its sessions at once.
//   tune <account> [--compact=220k] [--ultracode=on|off] [--workflow-size=small|medium|large|unrestricted] [--dry-run]
//   tune all ...                  every account on this machine, so that a move to another one finds them ready
//   tune <account> --undo          put back exactly the values that were there before the first tune or live
//   live <account> [role ...] [--compact=220k] [--ultracode=on|off] [--effort-up]   for sessions that already run (in screen)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { HOME, accountDir } from './session-folders.mjs';

const STORE = path.join(HOME, '.claude-sessions', 'tune');
const die = (m) => { console.error(m); process.exit(1); };
const wait = (s) => spawnSync('sleep', [String(process.env.CLAUDE_SESSIONS_PAUSE ?? s)]);
const get = (o, keys) => keys.reduce((v, k) => v?.[k], o);
const set = (o, keys, v) => {
  const last = keys.at(-1); const box = keys.slice(0, -1).reduce((x, k) => (x[k] ??= {}), o);
  if (v === undefined || v === null) delete box[last]; else box[last] = v;
};
const short = (src) => src.replace(/^claude-(\d+)$/, 'claude$1');
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
const write = (p, text, mode = 0o600) => { const t = `${p}.${process.pid}.tmp`; fs.writeFileSync(t, text, { mode }); fs.renameSync(t, p); };

function options(args, known) {
  const o = {}; const words = [];
  for (const a of args) {
    if (!a.startsWith('--')) { words.push(a); continue; }
    const [k, v = true] = a.slice(2).split(/=(.*)/s);
    if (!known.includes(k)) die(`unknown option --${k}`);
    o[k] = v;
  }
  if (!words.length) die('which account? e.g. claude0');
  if (o.ultracode !== undefined && !['on', 'off'].includes(o.ultracode)) die('--ultracode=on or --ultracode=off');
  if (o['workflow-size'] !== undefined && !['small', 'medium', 'large', 'unrestricted'].includes(o['workflow-size'])) die('--workflow-size: small, medium, large or unrestricted');
  if (o.compact !== undefined) tokensOf(o.compact);
  return { o, words };
}
function tokensOf(v) {
  const size = String(v).match(/^(\d+)(k?)$/i); const n = size ? Number(size[1]) * (size[2] ? 1000 : 1) : 0;
  if (n < 100000) die('--compact: at least 100k (the smallest window Claude Code accepts)');
  return n;
}

// One account's settings and our memory of what was there first. A linked settings.json is changed at its target; accounts
// that share one file share one memory.
function account(word) {
  const dir = accountDir(word); if (!fs.existsSync(dir)) die(`no account folder ${dir}`);
  let file = path.join(dir, 'settings.json');
  if (fs.existsSync(file)) file = fs.realpathSync(file);
  else if (fs.lstatSync(file, { throwIfNoEntry: false })) throw new Error(`${file} is a link to a missing file, left alone`);
  return { word, file, keep: path.join(STORE, `${path.relative(fs.realpathSync(HOME), path.join(fs.realpathSync(path.dirname(file)), path.basename(file))).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-/, '')}.memory`) };
}
// values: [key path, old value]; windows: every window per model at that time; targets: the windows we set.
function memory(a) {
  const t = read(a.keep); if (t === null) return null;
  try { const m = JSON.parse(t); if (m.values && m.windows && m.targets) return m; } catch { /* below */ }
  throw new Error(`${a.keep} is damaged: the old values are not readable, nothing changed`);
}
function parsed(a) {
  const raw = read(a.file);
  try { return { raw, cfg: raw === null ? {} : JSON.parse(raw) }; } catch { throw new Error(`${a.file} is not valid JSON, left alone`); }
}
const windows = (cfg) => Object.fromEntries(Object.entries(cfg.modelSettings || {}).filter(([, v]) => v?.autoCompactWindow !== undefined).map(([m, v]) => [m, v.autoCompactWindow]));
// Written BEFORE anything changes; what was remembered first is never overwritten.
function remember(a, cfg, change, target) {
  const m = memory(a) || { values: [], windows: windows(cfg), targets: [] };
  const known = new Set(m.values.map(([k]) => k.join('\0')));
  for (const [k] of change) if (!known.has(k.join('\0'))) {
    const now = get(cfg, k) ?? null;
    // A model's window that we set ourselves (live) is not the old value: that one is in the first list.
    m.values.push([k, k[0] === 'modelSettings' && m.targets.includes(now) ? m.windows[k[1]] ?? null : now]);
  }
  if (target && !m.targets.includes(target)) m.targets.push(target);
  fs.mkdirSync(STORE, { recursive: true }); write(a.keep, `${JSON.stringify(m)}\n`);
}

export function tune(args) {
  const { o, words } = options(args, ['compact', 'ultracode', 'workflow-size', 'dry-run', 'undo']);
  if (words.length > 1) die('one account, or "all"');
  const every = fs.readdirSync(HOME).filter((d) => /^\.claude(-\d+)?$/.test(d) && fs.statSync(path.join(HOME, d), { throwIfNoEntry: false })?.isDirectory()).map((d) => d.slice(1));
  for (const w of words[0] === 'all' ? every : words) {
    try { tuneOne(account(w), o); } catch (e) { console.error(`${w}: ${e.message}`); process.exitCode = 1; }
    console.log('');
  }
}
function changes(a, cfg, o) {
  if (o.undo) {
    const m = memory(a); if (!m) return null;
    const list = [...m.values];
    // /autocompact (live) saves the window under the running model: back to what that model had, or to nothing.
    for (const [model, now] of Object.entries(windows(cfg))) {
      const k = ['modelSettings', model, 'autoCompactWindow'];
      if (m.targets.includes(now) && !m.values.some(([x]) => x.join('\0') === k.join('\0'))) list.push([k, m.windows[model] ?? null]);
    }
    return list;
  }
  const tokens = tokensOf(o.compact ?? '220k'); const list = [[['autoCompactWindow'], tokens]];
  // A window saved per model wins over the general one, so a larger one there, or "auto", would undo it.
  for (const [m, v] of Object.entries(windows(cfg))) if (!(typeof v === 'number' && v <= tokens)) list.push([['modelSettings', m, 'autoCompactWindow'], tokens]);
  if (o.ultracode) list.push([['ultracode'], o.ultracode === 'on']);
  if (o['workflow-size']) list.push([['workflowSizeGuideline'], o['workflow-size']]);
  return list;
}
function tuneOne(a, o) {
  for (let turn = 0; turn < 5; turn++) {
    const { raw, cfg } = parsed(a); const list = changes(a, cfg, o);
    if (!list) { console.log(`${a.word}: nothing to undo`); return; }
    const table = [`| Setting (${a.file.replace(HOME, '~')}) | Before | After |\n|---|---|---|`, ...list.map(([k, v]) => `| ${k.join(' › ')} | ${get(cfg, k) ?? 'not set'} | ${v ?? 'not set'} |`)].join('\n');
    if (o['dry-run']) { console.log(`${table}\n\nDry run: nothing written.`); return; }
    if (!o.undo) remember(a, cfg, list, list[0][1]);
    for (const [k, v] of list) set(cfg, k, v);
    if (read(a.file) !== raw) continue; // a running session just saved something: start from its version
    write(a.file, `${JSON.stringify(cfg, null, 2)}\n`, raw === null ? 0o600 : fs.statSync(a.file).mode & 0o777);
    if (o.undo) fs.rmSync(a.keep);
    console.log(`${table}\n\nWritten. ${o.undo ? '' : `Way back: claude-sessions tune ${a.word} --undo. `}It counts for sessions started from now on; for running ones: claude-sessions live.`);
    return;
  }
  throw new Error(`${a.file} keeps changing, nothing written: try again`);
}

// ---- running sessions: type the command into their screen ----
// The input line stands between two border lines. Only an EMPTY one is safe: in a question or a choice list the same keys
// would answer it, and a draft would be sent along. Old versions of screen save other bytes for the prompt sign and the border.
const SIGN = '(?:\\u276f|>|\\?|o|\\xe2\\x9d\\xaf)';
const border = (l = '') => /(?:\0|\u2500|-|\?|q|\xe2\x94\x80){20}/.test(l);
function inputLine(text) {
  const l = text.split('\n'); const i = l.findLastIndex(border) - 1; // the LAST box only: an older empty one may stand above a question
  if (i > 0 && border(l[i - 1]) && !border(l[i])) {
    const m = l[i].match(new RegExp(`^${SIGN}[\\s\\xa0\\0\\xc2]*(.*?)[\\s\\xa0\\0]*$`));
    return m ? m[1] : null;
  }
  return null; // no input line: a question or something else is open
}
const echo = /\/(autocompact|effort)\b/;
const hits = (text, ok) => text.split('\n').filter((x) => !echo.test(x) && ok.test(x)).length;
// Taken = one confirmation more than before, or one below the command as the session repeats it.
function taken(before, after, ok) {
  if (hits(after, ok) > hits(before, ok)) return true;
  const l = after.split('\n'); const at = l.findLastIndex((x) => echo.test(x));
  return at >= 0 && l.slice(at + 1).some((x) => ok.test(x));
}

export function live(args) {
  const { o, words } = options(args, ['compact', 'ultracode', 'effort-up']);
  // [what to type, what the screen shows when it was taken]
  const cmds = []; const target = o.compact && tokensOf(o.compact);
  if (target) cmds.push([`/autocompact ${target}`, new RegExp(`window.*set to ${target / 1000}k`, 'i'), `compact window ${target / 1000}k`]);
  if (o.ultracode) cmds.push([o.ultracode === 'on' ? '/effort ultracode' : '/effort ultracode off', new RegExp(`ultracode ${o.ultracode}\\b`, 'i'), `ultracode ${o.ultracode}`]);
  if (!cmds.length && !o['effort-up']) die('what to switch? --compact=220k, --ultracode=on|off and/or --effort-up');
  const [src, ...roles] = words; const pre = `${short(src)}-`;
  const list = [...spawnSync('screen', ['-ls'], { encoding: 'utf8' }).stdout.matchAll(/^\s*(\d+\.(\S+))\s.*\((\w+)[^)]*\)\s*$/gm)]
    .map(([, id, name, state]) => ({ id, name, state, done: [], bad: false })).filter((s) => s.name.startsWith(pre) && (!roles.length || roles.includes(s.name.slice(pre.length))));
  if (!list.length) die(`no session of ${src} runs in screen`);
  // /autocompact also saves the window for later sessions of that account: remember the old ones, so that --undo knows them.
  if (target) { try { const a = account(short(src)); remember(a, parsed(a).cfg, [], target); } catch (e) { die(e.message); } }
  const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'cs-live-'));
  const type = (s, text) => spawnSync('screen', ['-S', s.id, '-p', '0', '-X', 'stuff', text]);
  const shots = (go) => {
    go.forEach((s, i) => spawnSync('screen', ['-S', s.id, '-p', '0', '-X', 'hardcopy', path.join(tmp, `${i}`)]));
    // screen writes the files on its own time: go on as soon as they are there, a question may open meanwhile
    for (let n = 0; n < 10 && go.some((s, i) => !fs.existsSync(path.join(tmp, `${i}`))); n++) spawnSync('sleep', ['0.1']);
    spawnSync('sleep', ['0.05']);
    return go.map((s, i) => { const f = path.join(tmp, `${i}`); let t = ''; try { t = fs.readFileSync(f, 'latin1'); } catch { /* not shown */ } fs.rmSync(f, { force: true }); return t; });
  };
  const stop = (s, why) => { s.done.push(why); s.bad = true; };
  // Someone may be typing in an attached screen: leave it alone.
  for (const s of list) if (s.state !== 'Detached') { s.done.push('skipped: attached, type it there yourself'); s.off = true; }
  const free = () => {
    const go = list.filter((s) => !s.off && !s.bad); const now = shots(go);
    go.forEach((s, i) => { s.before = now[i]; if (inputLine(now[i]) !== '') stop(s, 'skipped: a question or a draft is open, look into it'); });
    return go.filter((s) => !s.bad);
  };
  for (const [text, ok, done] of cmds) {
    let go = free(); go.forEach((s) => type(s, text)); wait(1.5);
    // Enter only where the line now holds exactly our command.
    const typed = shots(go); go = go.filter((s, i) => inputLine(typed[i]) === text || stop(s, `${text} typed but NOT sent: the screen changed meanwhile, look into it`));
    go.forEach((s) => type(s, '\r')); wait(6);
    const after = shots(go); go.forEach((s, i) => (taken(s.before, after[i], ok) ? s.done.push(done) : stop(s, `${text} sent, confirmation not seen: look into it`)));
  }
  if (o['effort-up']) free().forEach((s) => { type(s, '\x1b[1;2A'); s.done.push('effort one level up sent'); }); // Shift+Up: this session only; /effort would save it for all
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('| Session | State |\n|---|---|');
  for (const s of list) console.log(`| ${s.name} | ${s.done.join(', ')} |`);
  if (target) console.log(`\nThe window is also saved for later sessions of ${src}. Way back: claude-sessions tune ${src} --undo.`);
  if (list.some((s) => s.bad)) process.exitCode = 1;
}
