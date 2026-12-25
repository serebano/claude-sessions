---
name: resume-all-sessions
description: Start all sessions of another account again in this account, each with its own name, Remote Control on and no permission prompts if the user chose that. Use when the user says "/resume-all-sessions claude0", "resume all sessions of claude0", "start all sessions from claude0 here", or moves to a new account. Also answers which version of claude-sessions the accounts have.
user-invocable: true
---

# resume-all-sessions

Argument: the account the sessions ran in until now, e.g. `claude0` (also `claude-0`). More words = only these roles, e.g. `claude0 billing seo`.

Run from the workspace root:

    node ~/.claude-sessions/current/bin/claude-sessions.mjs resume-all <arguments>

It reads the same list as `/list-sessions <account>` (or, without one, the names in that account's own transcripts), starts each session
in its own `screen`, in the FOLDER the old session worked in, in THIS account as `<this account>-<role>`, with Remote Control on, and tells it to run `/resume-session <old name>`.
What runs already is skipped, so it can be run again. `--dry-run` starts nothing.

**Always write a session as `name (its folder)`**, in tables, reports and messages to other sessions, e.g. `claude0-billing (~/work/shop)`. The scripts print it that way; never drop the folder.

Then:
1. Show the user its table, short, in their language. A `STOP:` line says what is missing; tell the user that one step.
2. If the old account had a main session (`<account>-main` or `<account>`): this session takes it over itself, with the resume-session skill.
3. Tell each old session that is still alive, once: "handed over to <new name>, stop your watches and timers, no answer needed". Two sessions must not work on one task. Don't kill old processes; ask the user to close the old windows.

`--bypass` / `--no-bypass` decide whether the new sessions run without permission prompts; without either, the user's saved choice
in `~/.claude-sessions/config.json` counts. Never turn bypass on by yourself.

Version: `node ~/.claude-sessions/current/bin/claude-sessions.mjs version` shows what every account has and whether all are the same.
