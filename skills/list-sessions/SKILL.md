---
name: list-sessions
description: Show which sessions of an account were running or paused and how to resume each in another account. Use when the user says "/list-sessions <account>", "list sessions <account>", "which sessions do I resume", or after a pause or usage-limit stop.
---

# list-sessions

Argument: the account (config-dir) name, e.g. `claude3` or `claude-3`. No argument: list the accounts that have a paused list.

Run from the workspace root:

    node ~/.claude-sessions/current/bin/list-sessions.mjs <account>

Show the user the table it prints (session, role/lane, state at pause, handoff file, resume command) and the
"Handoff freshness now" lines, concisely. End with the exact commands to type in the new account: one
`/resume-session <name>` per session that was working, or `/resume-all-sessions <account>` for all of them at once.

**Always write a session as `name (its folder)`**, in tables, reports and messages to other sessions, e.g. `claude0-billing (~/work/shop)`. The scripts print it that way; never drop the folder.

## Writing the list (main session, at EVERY pause)

When the user pauses the sessions of an account, or the account hits a usage limit, its main session writes
`.coordination/sessions/paused/<account>.md` (overwrite each time):

1. List the live sessions (Claude Code: `ListAgents`; otherwise the `.coordination/sessions/*.md` files).
2. One row per session: name (its folder), role/lane, state at pause, handoff file, resume command (`/resume-session <name>`).
3. Codex tasks that run or wait for a check: the output of `node ~/.claude-sessions/current/bin/claude-sessions.mjs codex status`, and the scripts of the project if it has its own.
4. A header with when and why it paused, the account's limit/reset if known, and how to resume in another account.

Template: `.coordination/sessions/paused/example.md`.
