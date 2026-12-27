---
name: save-usage
description: Find out where the Claude usage of an account goes and make it last without losing quality or speed - measure, set, tell every session, measure again. Use when the user says "/save-usage", "save tokens", "why is the usage going so fast", "make the usage last", "optimize the sessions", or when several sessions run on one account.
---

# save-usage

Argument: the account whose sessions to optimize, e.g. `claude2`; none = this account. `CS` below = `node ~/.claude-sessions/current/bin/claude-sessions.mjs`.
Run it in the main session only. Quality is never the saving: no skipped test, check or review.

1. **Measure first.** `CS burn <account> --hours=24` shows the share of re-reading, cache writes and real output, the cost per session and model, and what started the turns. Tell the user the three biggest causes in one small table. Don't change what the numbers don't show.
2. **Set.** `CS tune <account> --dry-run`, then without it: contexts are compacted at a window of 220k instead of far later. Usually the biggest saving, because every step re-reads the whole context. Way back: `CS tune <account> --undo`. The file counts only for sessions started from now on (seen: open ones grew past 300k): give the running ones the same with `CS live <account> --compact=220k`. It skips sessions where a question or a draft is open and says so: never type into those yourself.
   `--ultracode=on` (workflows on every real task) and `--workflow-size=small` only when the user wants them: faster and more thorough, and it uses MORE. In sessions that already run: `CS live <account> --ultracode=on`. One effort level higher for the ones with hard work: `CS live <account> security billing --effort-up`.
3. **Rules.** Copy `~/.claude-sessions/current/templates/WORK-RULES.md` to `.coordination/WORK-RULES.md` (keep local additions) and point to it from the workspace's `AGENTS.md` in one line.
4. **Tell every session ONCE**, one message of at most 6 lines: the path of the rules, the two or three rules its own numbers break, "keep your handoff current, the context is compacted earlier now", "don't answer". Nothing else changes in their work.
5. **Agents.** `lookup` (Haiku, low), `builder` (Sonnet, high), `checker` (Opus, high), `designer` (Fable, high) are installed with this kit. A session that was open before the install may not know them yet ("agent type not found"): give model and effort in the call and let the brief start with "Your rules: read ~/.claude-sessions/current/agents/builder.md first". Never start an agent without a model: it runs on the session's own.
6. **Measure again** after an hour with `--hours=1`, compare the average context and the share of messages with step 1, and say plainly whether it helped. Usage still too fast: look at the top session in the table, not at everybody.

## Hourly report (when the user wants one)

One list of everything the user asked for, one owner per row, in `.coordination/ledger/ledger.json` (shape: `templates/ledger.example.json`). Sessions append to `closed.txt` when a row is delivered, with the proof; the main session opens the proof before it counts. `CS report --save` prints the coloured table: project %, usage %, the change since the last report, every area. Schedule it hourly in the main session and add at most three short lists under it: live now, in work, stuck.
