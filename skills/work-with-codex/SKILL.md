---
name: work-with-codex
description: Work with Codex as a second team from Claude Code. Claude plans, briefs, checks and integrates; Codex builds in parallel in its own copies behind a wall. Use when the user says "/work-with-codex", "connect Codex", "use Codex for this", "work with Codex", "give it to Codex", when a resumed session had Codex tasks, or when Claude's usage runs low while Codex has room.
user-invocable: true
---

# work-with-codex

`cs` = `node ~/.claude-sessions/current/bin/claude-sessions.mjs`. Run it from the workspace root.

## Connect (start here, also after a change of account)

1. `cs codex check`: installed, signed in, usage left, how many tasks at once. Not signed in: the USER runs `codex login`. Never open, copy or link Codex's sign-in files.
2. `cs codex status`: tasks run by themselves and outlive the Claude session that started them. Each one of the session you resume: `cs codex take <task> --owner <me>`, then wait for it or read its answer. Never start the same work again.
3. Read `.coordination/codex-rules.md` if the project has one: its rules go into every brief by themselves. A project with its own Codex scripts says so there; then use those.
4. Tell the user in one line: what Codex does now and what is free.

## Who does what

| Claude | Codex |
|---|---|
| talks to the user, decides, splits the work | features, repairs, refactorings with a clear goal |
| design and mockups, unless the user wants them from Codex | tests, audits, comparisons, long searches in code |
| reads every diff, runs the whole suite, merges | a second opinion on a risky diff, in a task of its own |
| signing, publishing, servers, accounts, money, real data | never any of these |

The user's permission for a publication, a server or a payment is Claude's to ask for. It is never passed on in a brief.

## Share by usage

Look at both sides (`cs codex check`, and `claude -p "/usage"` or the user's monitor) before you hand out work and after each batch. Defaults, the user's own rule wins:

- Claude below 70 %: both build. Claude 70 to 85 %: everything with a clear goal goes to Codex. Above 85 %: Claude only briefs, checks and merges. Above 92 %: only what must be finished; write the handoff.
- Codex: up to 4 tasks below 70 %, 2 below 85 %, 1 below 95 %, then none until the reset.
- Neither side waits for the other. A small change that is quicker to make than to brief: make it yourself.

## One task

1. **Cut it well.** One goal, one copy, about 10 to 60 minutes. Tasks that run together must not touch the same files; when two sides meet, write the contract (names, fields, errors) first and give the same file to both.
2. **Copy:** `cs codex copy <copy> --repo <path> --ref <branch>`. A new branch on the newest base each time; a copy is used again, so its build cache stays warm.
3. **Brief** in a file: goal and why; where to look (paths, commits); what exists and must be reused; what must not change; done when (tests, pictures); what to report. Facts you already found, so that it does not search again. The common rules are added by themselves.
4. **Start:** `cs codex start <task> --copy <copy> --file <brief.md> --title "<plain title>" --effort <effort> --owner <me>`. `--read <folder>` opens one more folder for reading. `--dry-run` shows the brief and the wall.
   Effort: `low` mechanical, `medium` ordinary code, `high` several modules, security or a hard fault. More only if high failed.
5. **Wait** in ONE background command: `cs codex wait <task> [<task> ..]`. It ends when the first one ends. No polling, no reading of the journal meanwhile.
6. **Read:** `cs codex answer <task>`: answer, commits, changed files, what was not committed.
7. **Check before you merge.** An answer is a claim. Read the diff of what matters (rights, data, money, deletion), run the tests yourself, and run what the wall closed: local servers, browsers, containers, signing. A full suite once per batch, not per task.
8. **Merge** the branch as the command at the end of the answer says, then give the copy its next task.
   Repairs: `cs codex start <new task> --continue <task> --file <findings.md>` goes on in the same conversation, which knows the code already.

## What we learned

- The wall closes the home folder, other copies, local ports, keys and system programs. Tests that need them fail inside: that is expected, they are yours to run. Don't open the wall to make a test pass.
- A `lost` task means its runner died (restart, sleep). Commits and files are still in the copy: look, commit what is good, then `--continue`.
- Two tasks that change the same module cost more in the merge than they save. Run them one after the other, or let one task put both together.
- Big goal: first the contract, then the parts side by side, then ONE task that joins them and walks the whole way as a user would, with pictures.
- Ask for pictures of every screen and look at them yourself. Tests don't see a wrong margin.
- Copies and answers stay. Delete a copy only when its branch is merged, and only a copy this kit made.

## Write it down

In your handoff file, one block per running task: `Codex <effort> · <title>`, task name, copy, branch, base commit, what comes after (`Next: check, merge into <branch>`). That block plus `cs codex status` is all a session on another account needs.
