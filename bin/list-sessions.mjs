#!/usr/bin/env node
// list-sessions <account> | --handoffs   (every session is shown as "name (folder)")   e.g. `node .coordination/bin/list-sessions.mjs claude3`
//
// Prints the list of sessions an account had when it last paused
// (.coordination/sessions/paused/<account>.md, written by that account's main session at every pause),
// then the live State:/Updated: line of every handoff file the list names, so you know which
// sessions to resume in another account with `/resume-session <name>`.
//
// Workspace root: $CLAUDE_SESSIONS_ROOT, else two levels above this file (.coordination/bin/ -> root), else the
// nearest parent of the current folder with .coordination/, else the workspace saved by `claude-sessions install`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bare, folderOf, sessionFolders, show } from './session-folders.mjs';

function findRoot() {
  const has = (d) => fs.existsSync(path.join(d, '.coordination'));
  const copied = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  if (has(copied)) return copied;
  for (let d = process.cwd(); d !== path.dirname(d); d = path.dirname(d)) if (has(d)) return d;
  try {
    const home = process.env.CLAUDE_SESSIONS_HOME || os.homedir();
    return JSON.parse(fs.readFileSync(path.join(home, '.claude-sessions/config.json'), 'utf8')).workspace || copied;
  } catch { return copied; }
}
const root = process.env.CLAUDE_SESSIONS_ROOT || findRoot();
const dir = path.join(root, '.coordination/sessions/paused');
const arg = (process.argv[2] || '').trim();
const known = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)) : [];

// A handoff can have another name than its session; the paused lists know both ("| claude0-mini | ... /resume-session claude0-miniapp").
const alias = new Map();
for (const k of known) for (const line of fs.readFileSync(path.join(dir, `${k}.md`), 'utf8').split('\n')) {
  const resume = /^\s*\|/.test(line) && line.match(/\/resume-session\s+([A-Za-z0-9._-]+)/)?.[1];
  const name = resume && line.split('|').map((c) => bare(c.replace(/`/g, ''))).find((c) => /^claude[A-Za-z0-9._-]*$/.test(c));
  if (name && name !== resume) alias.set(resume, name);
}
const label = (name) => show(name, folderOf(name) || (alias.has(name) ? folderOf(alias.get(name)) : null));
// The State:/Updated: lines of one handoff file, after the session's name and folder.
function handoffLine(rel) {
  const p = path.join(root, rel);
  const id = path.basename(rel, '.md');
  if (!fs.existsSync(p)) return `- ${label(id)} · ${rel}: MISSING`;
  const head = fs.readFileSync(p, 'utf8').split('\n').slice(0, 40).map((l) => l.replace(/^[-*>\s]+/, ''));
  // Without a transcript the handoff's own "Folder:" line still knows it.
  const noted = head.find((l) => /^\**Folder:?\**/i.test(l))?.replace(/^\**Folder:?\**\s*/i, '').replace(/`/g, '').trim();
  const name = label(id).endsWith('(folder unknown)') && noted ? show(id, noted) : label(id);
  const state = head.find((l) => /^\**State:?\**/i.test(l)) || '';
  const updated = head.find((l) => /^\**Updated:?\**/i.test(l)) || '';
  const mtime = fs.statSync(p).mtime.toISOString().slice(0, 16).replace('T', ' ');
  return `- ${name} · ${rel} · modified ${mtime}Z${state ? ` · ${state.slice(0, 90)}` : ''}${updated ? ` · ${updated.slice(0, 60)}` : ''}`;
}
if (arg === '--handoffs') {
  const d = path.join(root, '.coordination/handoffs/live');
  const files = (fs.existsSync(d) ? fs.readdirSync(d) : []).filter((f) => f.endsWith('.md') && f !== 'README.md' && /^\W*State:/mi.test(fs.readFileSync(path.join(d, f), 'utf8').slice(0, 2000)));
  files.forEach((f) => console.log(handoffLine(`.coordination/handoffs/live/${f}`)));
  process.exit(files.length ? 0 : 1);
}
if (!arg) {
  console.log(`usage: list-sessions <account>\nknown: ${known.join(', ') || '(none yet)'}`);
  process.exit(known.length ? 0 : 1);
}
// Accept "claude-3" for "claude3" and the other way round.
const candidates = [arg, arg.replace(/-(\d+)$/, '$1'), arg.replace(/(\D)(\d+)$/, '$1-$2')];
const account = candidates.find((c) => known.includes(c));
if (!account) {
  console.log(`No paused list for "${arg}" (${path.relative(root, dir)}/<account>.md). Known: ${known.join(', ') || '(none yet)'}`);
  const src = arg.replace(/^claude-(\d+)$/, 'claude$1');
  const found = [...sessionFolders(src)].filter(([n]) => n === src || n.startsWith(`${src}-`)).sort(([a], [b]) => a.localeCompare(b));
  if (!found.length) process.exit(1);
  console.log(`\nSessions of ${src} in the last 14 days, from its transcripts:\n\n| Session (folder) | Last used | Resume command |\n|---|---|---|`);
  for (const [n, v] of found) console.log(`| ${show(n, v.cwd)} | ${new Date(v.m).toISOString().slice(0, 16).replace('T', ' ')}Z | \`/resume-session ${n}\` |`);
  process.exit(0);
}

const text = fs.readFileSync(path.join(dir, `${account}.md`), 'utf8');
// The session's name is the first cell that names a session of this account; its folder is added behind it.
const id = account.replace(/-(\d+)$/, '$1');
const isSession = (n) => /^claude[A-Za-z0-9._-]*$/.test(n) && n.replace(/^claude-(\d+)/, 'claude$1').match(/^claude\d*/)[0] === id.match(/^claude\d*/)?.[0];
console.log(text.trimEnd().split('\n').map((line) => {
  if (!/^\s*\|/.test(line)) return line;
  const cells = line.split('|');
  const i = cells.findIndex((c) => isSession(bare(c.replace(/`/g, ''))));
  if (i >= 0) cells[i] = ` ${label(bare(cells[i].replace(/`/g, '')))} `;
  return cells.join('|');
}).join('\n'));

const handoffs = [...new Set([...text.matchAll(/\.coordination\/handoffs\/live\/[\w.-]+\.md/g)].map((m) => m[0]))];
if (handoffs.length) {
  console.log('\n## Handoff freshness now');
  for (const rel of handoffs) console.log(handoffLine(rel));
}
