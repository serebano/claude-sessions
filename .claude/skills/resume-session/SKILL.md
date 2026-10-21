---
name: resume-session
description: Take over and continue the in-flight work of another paused or stopped Claude/Codex session in this workspace. Use when the owner says "resume claude-N", "continue claude-N's work", "/resume-session claude-N", or a session is paused on usage limits.
---

# resume-session

Argument: the session to resume, e.g. `claude-0`. If none is given, list `.coordination/handoffs/live/*.md` with their `State:` and `Updated:` lines and ask which one to resume.

Paths are relative to the workspace root (the directory holding `.coordination/`). Protocol: `.coordination/handoffs/live/README.md`.

## Steps

1. **Who am I.** My name is my config dir: `basename "$CLAUDE_CONFIG_DIR"` (e.g. `claude-3`; `claude` for a default `~/.claude`). Never resume yourself.
2. **Read the handoff.** `.coordination/handoffs/live/<target>.md`. Also read the target's session files (`.coordination/sessions/<target>*.md`, newest first) and the last ~30 lines of `.coordination/sessions/log.md`. If there is no handoff file, rebuild the task list from the target's ACTIVE session files, its open PRs (for example `gh pr list --author @me` in the repos named in those files) and its worktrees.
3. **Is the target really stopped?**
   - If a usage CLI is installed, check the target's limits with it, using the handoff's `Usage dir:` (for the claude-usage CLI: `claude-usage --json --config-dir <Usage dir>`). Skip this if none is installed.
   - Check whether its process is alive (`ps -Ao pid,command | grep "CLAUDE_CONFIG_DIR=<dir>"`, or ListAgents).
   - If it is alive and not paused, do not take over. Message it (SendMessage) and tell the owner.
   - If it is paused or dead, continue.
4. **Lock what you take.** For each block whose Status is not `done`:
   - set `Taken over by: <me> at <UTC>` and `Owner: <me>`;
   - add a dated note to the target's session file: `<UTC> <me> took over T<n> (owner asked)`;
   - add one line to `.coordination/sessions/log.md`.
   Then copy the blocks into your own `.coordination/handoffs/live/<me>.md` with the same T ids prefixed `<target>/`, and refresh `.coordination/sessions/<me>.md`.
5. **Re-verify, then continue.** The world moved while the target was paused. For each block, read the live state first (PR head, CI result, labels, merge queue, issue state, any production check) and only then do the `Next:` step.
   - Re-launch any helper with the model named in the block title, and give it the block's text plus what you verified.
   - Pure waiting (CI, queue) needs no strong model: use a cheap model or a background watcher.
6. **Follow the workspace rules.** The team rules in `AGENTS.md` apply: one heavy run, the ship queue, never stash/reset dirty lanes, other sessions' lanes need their owner's OK.
7. **Finish or hand back.** Mark blocks `done` when verified. When the target wakes up it reads its file, sees your takeover and leaves those blocks alone. Message it if it should take a task back.
8. **Report to the owner, briefly:** what you took over, the state you found for each task, what you did next.
