// Which folder does a session work in? Shared by every command of the kit, so that a session is always shown as
// "name (folder)". Claude Code keeps transcripts per START folder: ~/.claude-N/projects/<folder with dashes>/*.jsonl
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const HOME = process.env.CLAUDE_SESSIONS_HOME || os.homedir();
export function accountDir(name) {
  const n = name.replace(/^claude-?(\d+)$/, 'claude-$1');
  return [`.${n}`, `.${name}`].map((d) => path.join(HOME, d)).find((d) => fs.existsSync(d)) || path.join(HOME, `.${n}`);
}
const slugOf = (dir) => dir.replace(/[^A-Za-z0-9]/g, '-');

// The folder a transcript was started in: the one its own folder is named after; a later "cd" must not win.
export function transcriptFolder(file, text) {
  const cwds = [...text.matchAll(/"cwd":("(?:[^"\\]|\\.)*")/g)].map((x) => { try { return JSON.parse(x[1]); } catch { return null; } });
  if (file.includes('/.codex/')) return cwds.find(Boolean) || null; // Codex sorts by date and writes the folder first
  const slug = path.basename(path.dirname(file));
  return cwds.find((c) => c && slugOf(c) === slug) || null;
}

// Every named session of one account (claude0, claude-3, claude) in ANY folder: name -> { m, cwd }, newest transcript wins.
const cache = new Map();
export function sessionFolders(account, days = 14) {
  const key = `${account} ${days}`;
  if (cache.has(key)) return cache.get(key);
  const seen = new Map(); cache.set(key, seen);
  const base = path.join(accountDir(account), 'projects');
  const since = Date.now() - days * 86400e3;
  const buf = Buffer.alloc(262144);
  for (const d of fs.existsSync(base) ? fs.readdirSync(base, { withFileTypes: true }) : []) {
    if (!d.isDirectory()) continue;
    for (const f of fs.readdirSync(path.join(base, d.name)).filter((x) => x.endsWith('.jsonl'))) {
      const p = path.join(base, d.name, f);
      const { mtimeMs: m, size } = fs.statSync(p);
      if (m < since) continue;
      const fd = fs.openSync(p, 'r');
      const part = (at) => buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, at)).toString();
      const head = part(0); const tail = size > buf.length ? part(size - buf.length) : head; fs.closeSync(fd);
      // A renamed session counts under its last name.
      const titles = (t) => [...t.matchAll(/"type":"custom-title","customTitle":"([A-Za-z0-9._-]+)"/g)].map((x) => x[1]);
      const name = titles(tail).pop() || titles(head).pop();
      if (!name || (seen.get(name)?.m || 0) >= m) continue;
      seen.set(name, { m, cwd: transcriptFolder(p, `${head}\n${tail}`) });
    }
  }
  return seen;
}

export const short = (dir) => (dir === HOME || dir?.startsWith(`${HOME}/`) ? `~${dir.slice(HOME.length)}` : dir);
export const show = (name, dir) => `${name} (${dir ? short(dir) : 'folder unknown'})`;
export const bare = (name) => name.replace(/\s*\(.*\)\s*$/, '').trim();
// Codex: the thread's name is in session_index.jsonl, its folder in the first line of its transcript.
let codex;
function codexFolders() {
  if (codex) return codex;
  codex = new Map();
  const base = path.join(HOME, '.codex');
  const names = new Map();
  try { for (const l of fs.readFileSync(path.join(base, 'session_index.jsonl'), 'utf8').split('\n')) { try { const r = JSON.parse(l); if (r.thread_name) names.set(r.id, r.thread_name); } catch { /* not a row */ } } } catch { return codex; }
  const walk = (d) => { for (const f of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { walk(p); continue; }
    const name = names.get(f.name.match(/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/)?.[1]);
    if (!name) continue;
    const m = fs.statSync(p).mtimeMs;
    if ((codex.get(name)?.m || 0) >= m) continue;
    const fd = fs.openSync(p, 'r'); const buf = Buffer.alloc(65536);
    const text = buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, 0)).toString(); fs.closeSync(fd);
    codex.set(name, { m, cwd: transcriptFolder(p, text) });
  } };
  walk(path.join(base, 'sessions'));
  return codex;
}
export function folderOf(name) {
  if (/^codex(-|$)/.test(name)) return codexFolders().get(name)?.cwd || null;
  const account = name.match(/^claude(?:-?\d+)?(?=-|$)/)?.[0];
  return account ? sessionFolders(account, 60).get(name)?.cwd || null : null;
}
export const label = (name) => show(name, folderOf(name));
