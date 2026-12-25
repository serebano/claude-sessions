#!/usr/bin/env node
// asks.mjs: what the user really asked, read from a session's own transcripts, so a takeover misses nothing the
// handoff file forgot. Read-only.
//   node asks.mjs <target> [--since=<ISO|Nd>] [--thread=<name|id>] [--json]
// <target> = a session name (claude0-billing), an account (claude-0, claude0), a Codex session (codex, codex-...)
// or the absolute path of a .jsonl transcript. A session name reads only the transcripts with that name.
// Workspace: $CLAUDE_SESSIONS_ROOT, else the current folder. Default --since: 7d.
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, basename } from "node:path";
import { homedir } from "node:os";
import { show, transcriptFolder } from "../../bin/session-folders.mjs";

const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith("--"));
if (!target) { console.error("usage: asks.mjs <claude-N | transcript.jsonl> [--since=<ISO|Nd>] [--json]"); process.exit(2); }
const flag = (n) => args.find((a) => a.startsWith(`--${n}=`))?.split("=").slice(1).join("=") ?? null;
const sinceArg = flag("since") ?? "7d";
const since = /^\d+d$/.test(sinceArg) ? Date.now() - Number.parseInt(sinceArg, 10) * 86400e3 : Date.parse(sinceArg);
const asJson = args.includes("--json");

function codexTranscripts() {
  const home = join(homedir(), ".codex");
  const idx = existsSync(join(home, "session_index.jsonl")) ? readFileSync(join(home, "session_index.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : [];
  const want = flag("thread") ?? target;
  const ids = new Set(idx.filter((r) => r.id === want || String(r.thread_name ?? "").includes(want)).map((r) => r.id));
  if (!ids.size) { console.error(`no Codex thread matching "${want}" (use --thread=<name|id>); threads:\n${[...new Set(idx.map((r) => `${r.id} ${r.thread_name}`))].join("\n")}`); process.exit(1); }
  const files = [];
  const walk = (d) => { for (const f of readdirSync(d, { withFileTypes: true })) { const p = join(d, f.name); if (f.isDirectory()) walk(p); else if (f.name.endsWith(".jsonl") && [...ids].some((id) => f.name.includes(id))) { const m = statSync(p).mtimeMs; if (m >= since) files.push({ p, m }); } } };
  walk(join(home, "sessions"));
  return files.sort((a, b) => a.m - b.m).map((x) => x.p);
}

function transcripts() {
  if (target.endsWith(".jsonl")) return [target];
  if (/^codex(-|$)/.test(target)) return codexTranscripts();
  const m = target.match(/^claude-?(\d+)(?:-(.+))?$/);
  const dir = m ? [`.claude-${m[1]}`, `.claude${m[1]}`].find((d) => existsSync(join(homedir(), d))) ?? `.claude-${m[1]}` : ".claude";
  const session = m?.[2] ? target : null;
  const root = join(homedir(), dir, "projects");
  if (!existsSync(root)) { console.error(`no ${root}`); process.exit(1); }
  const slug = (process.env.CLAUDE_SESSIONS_ROOT ?? process.cwd()).replace(/[^A-Za-z0-9]/g, "-");
  const files = [];
  for (const d of readdirSync(root)) {
    // a named session may have run in any folder; an account name means this workspace only
    if ((!session && !d.startsWith(slug)) || !statSync(join(root, d)).isDirectory()) continue;
    for (const f of readdirSync(join(root, d))) {
      if (!f.endsWith(".jsonl")) continue;
      const p = join(root, d, f);
      const mt = statSync(p).mtimeMs;
      if (mt < since) continue;
      if (session && !readFileSync(p, "utf8").includes(`"customTitle":"${session}"`)) continue;
      files.push({ p, m: mt });
    }
  }
  if (!files.length) { console.error(`no transcript of ${target} since ${new Date(since).toISOString()} in ${root}`); process.exit(1); }
  return files.sort((a, b) => a.m - b.m).map((x) => x.p);
}

const NOISE = /^(<system-reminder>|<task-notification>|<local-command|<command-(name|message|args)>|\[SYSTEM NOTIFICATION|Caveat: The messages below)/;
function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((c) => c?.type === "text").map((c) => c.text).join("\n");
}
function clean(t) {
  // drop embedded system reminders / notifications; keep the owner's words
  return t.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").replace(/<task-notification>[\s\S]*?<\/task-notification>/g, "").trim();
}

const out = [];
for (const p of transcripts()) {
  const asks = []; const summaries = []; let lastAssistant = null; let title = null;
  const body = readFileSync(p, "utf8");
  const folder = transcriptFolder(p, body);
  for (const line of body.split("\n")) {
    if (!line.trim()) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (e.type === "custom-title") title = e.customTitle;
    // Codex rollout entries
    if (e.type === "session_meta") title = title ?? `codex ${e.payload?.id ?? ""}`;
    if (e.type === "compacted" && e.payload?.message) { summaries.push({ at: e.timestamp, text: String(e.payload.message).slice(0, 6000) }); continue; }
    if (e.type === "response_item" && e.payload?.type === "message") {
      const t = (e.payload.content ?? []).filter((c) => c?.type === "input_text" || c?.type === "output_text").map((c) => c.text).join("\n").trim();
      if (!t) continue;
      if (e.payload.role === "assistant") { lastAssistant = { at: e.timestamp, text: t.slice(0, 3000) }; continue; }
      if (e.payload.role !== "user" || /^(# AGENTS\.md|<environment_context|<user_instructions|<turn_aborted)/.test(t)) continue;
      let text = t;
      if (t.includes("<send_user_message_question_reply>")) {
        text = t.split("<send_user_message_question_reply>").slice(1).map((c) => { const b = c.split("</send_user_message_question_reply>")[0].trim(); try { return JSON.parse(b).map((q) => `Q: ${q.question}\nA: ${q.answer ?? JSON.stringify(q.answers ?? q)}`).join("\n"); } catch { return b; } }).join("\n");
      }
      asks.push({ at: e.timestamp, text: text.slice(0, 2000) });
      continue;
    }
    if (e.type === "user" && e.message?.role === "user") {
      if (e.isCompactSummary) { summaries.push({ at: e.timestamp, text: clean(textOf(e.message.content)).slice(0, 6000) }); continue; }
      if (e.isMeta || e.toolUseResult) continue;
      const raw = textOf(e.message.content);
      if (!raw || Array.isArray(e.message.content) && e.message.content.some((c) => c?.type === "tool_result")) continue;
      const t = clean(raw);
      if (!t || NOISE.test(t)) continue;
      asks.push({ at: e.timestamp, text: t.slice(0, 2000) });
    }
    // mid-turn owner messages arrive as queued/attachment text: "The user sent a new message while you were working: …"
    const s = JSON.stringify(e);
    for (const m of s.matchAll(/The user sent a new message while you were working:\\n([^"]*?)\\n\\nThis is how/g)) {
      asks.push({ at: e.timestamp, text: JSON.parse(`"${m[1]}"`).slice(0, 2000), midTurn: true });
    }
    if (e.type === "assistant") {
      const t = textOf(e.message?.content);
      if (t && t.trim()) lastAssistant = { at: e.timestamp, text: t.trim().slice(0, 3000) };
    }
  }
  const seen = new Set();
  const uniq = asks.filter((a) => { const k = a.text; if (seen.has(k)) return false; seen.add(k); return true; });
  out.push({ transcript: p, title, folder, asks: uniq, summaries, lastAssistant });
}

if (asJson) { console.log(JSON.stringify(out, null, 1)); process.exit(0); }
for (const t of out) {
  console.log(`\n=== ${show(t.title || "unnamed session", t.folder)} · ${basename(t.transcript)} — ${t.asks.length} owner message(s), ${t.summaries.length} compaction summary(ies)`);
  for (const s of t.summaries) console.log(`\n--- compaction summary ${s.at}\n${s.text}`);
  for (const a of t.asks) console.log(`\n[${a.at}]${a.midTurn ? " (mid-turn)" : ""} ${a.text}`);
  if (t.lastAssistant) console.log(`\n--- last assistant text ${t.lastAssistant.at}\n${t.lastAssistant.text}`);
}
