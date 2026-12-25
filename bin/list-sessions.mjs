#!/usr/bin/env node
// list-sessions <account>   e.g. `node .coordination/bin/list-sessions.mjs claude3`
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

if (!arg) {
  console.log(`usage: list-sessions <account>\nknown: ${known.join(', ') || '(none yet)'}`);
  process.exit(known.length ? 0 : 1);
}
// Accept "claude-3" for "claude3" and the other way round.
const candidates = [arg, arg.replace(/-(\d+)$/, '$1'), arg.replace(/(\D)(\d+)$/, '$1-$2')];
const account = candidates.find((c) => known.includes(c));
if (!account) {
  console.log(`No paused list for "${arg}" (${path.relative(root, dir)}/<account>.md).`);
  console.log(`Known: ${known.join(', ') || '(none yet)'}`);
  const sdir = path.join(root, '.coordination/sessions');
  const live = fs.existsSync(sdir) ? fs.readdirSync(sdir).filter((f) => f.endsWith('.md') && candidates.some((c) => f.startsWith(c))) : [];
  if (live.length) console.log(`Session files: ${live.map((f) => f.slice(0, -3)).join(', ')}`);
  process.exit(1);
}

const text = fs.readFileSync(path.join(dir, `${account}.md`), 'utf8');
console.log(text.trimEnd());

const handoffs = [...new Set([...text.matchAll(/\.coordination\/handoffs\/live\/[\w.-]+\.md/g)].map((m) => m[0]))];
if (handoffs.length) {
  console.log('\n## Handoff freshness now');
  for (const rel of handoffs) {
    const p = path.join(root, rel);
    if (!fs.existsSync(p)) { console.log(`- ${rel}: MISSING`); continue; }
    const head = fs.readFileSync(p, 'utf8').split('\n').slice(0, 40).map((l) => l.replace(/^[-*>\s]+/, ''));
    const state = head.find((l) => /^\**State:?\**/i.test(l)) || '';
    const updated = head.find((l) => /^\**Updated:?\**/i.test(l)) || '';
    const mtime = fs.statSync(p).mtime.toISOString().slice(0, 16).replace('T', ' ');
    console.log(`- ${rel} · modified ${mtime}Z${state ? ` · ${state.slice(0, 90)}` : ''}${updated ? ` · ${updated.slice(0, 60)}` : ''}`);
  }
}
