# claude-sessions

A small kit that lets several Claude Code sessions (separate config dirs such as `~/.claude-0` ... `~/.claude-6`, optionally Codex too) work in **one workspace as a team**, and lets any session **resume another's in-flight work** when it pauses, for example on a usage limit.

Plain files and one skill. No daemon, no service, no dependencies beyond POSIX `sh`.

## Why

Parallel sessions collide: two edit the same branch, three start heavy builds, one hits its usage limit mid-task and its context is lost. This kit gives them:

- shared **team rules** (`AGENTS.md` snippet): who holds what, one heavy run each, a FIFO ship queue;
- a per-session **handoff file** that is complete enough for a stranger to continue the work;
- a **`/resume-session <name>`** skill that takes over those tasks safely (with a lock).

## Install (2 minutes)

From your workspace root:

```sh
KIT=/path/to/claude-sessions
mkdir -p .claude/skills .coordination
cp -R "$KIT/.claude/skills/resume-session" "$KIT/.claude/skills/list-sessions" .claude/skills/
cp -R "$KIT/.coordination/handoffs" "$KIT/.coordination/sessions" .coordination/
mkdir -p .coordination/bin && cp "$KIT/bin/handoff-state.sh" "$KIT/bin/list-sessions.mjs" .coordination/bin/
cat "$KIT/templates/AGENTS.md" >> AGENTS.md
```

For the skill to be available in every session, keep `.claude/skills/` in the workspace (all sessions started there see it), or copy it to each `~/.claude-N/skills/`.

## Usage

Each session writes `.coordination/sessions/<name>.md` (focus, lanes, PRs) and `.coordination/handoffs/live/<name>.md` (one block per task; see `.coordination/handoffs/live/example.md`). The name is `basename "$CLAUDE_CONFIG_DIR"`.

When a session pauses, open another one and type:

```
/resume-session claude-0
```

The resumer reads the handoff, confirms the target is really stopped, marks each unfinished block `Taken over by: <me>`, re-verifies live state (PR, CI, queue), then continues with the block's `Next:` step. When the original wakes up it sees the takeover and leaves those blocks alone. Full protocol: `.coordination/handoffs/live/README.md`.

## How pausing works

A session pauses when it hits a usage limit, crashes, or you close it. Nothing is lost if its handoff file is current. `bin/handoff-state.sh <session> pause` rewrites the file's `State:` line to `PAUSED (usage 95% 5h, resumes <UTC>) ...` so other sessions see it at a glance; `resume` sets it back to `ACTIVE`. Both append a line to `.coordination/sessions/log.md`. You can run it by hand, or let a monitor do it.

The script finds the workspace via `$CLAUDE_SESSIONS_ROOT`, or else the parent directory of its own location. A missing handoff file is a silent no-op.

## Optional: wire it to a usage monitor

Any monitor that can run a command on pause and resume works:

```sh
node ~/claude-usage/bin/claude-usage-monitor.mjs --config-dir ~/.claude-0 --threshold 95 \
  --on-pause  ".coordination/bin/handoff-state.sh claude-0 pause" \
  --on-resume ".coordination/bin/handoff-state.sh claude-0 resume"
```

[claude-usage](https://github.com/serebano/claude-usage) is one compatible monitor. It exports `CLAUDE_USAGE_PERCENT`, `CLAUDE_USAGE_REASON` and `CLAUDE_USAGE_RESUMES_AT` to the hook, which `handoff-state.sh` puts into the State line (they default to `?`/`limit` when unset). Ready-made launchd and systemd units are in `examples/`.

## Model routing

Prefix every task title (and its handoff block, session-file heading and helper label) with the model that runs it, e.g. `Sonnet 5.5 · Rebase the docs lane`. A resumer then re-launches each helper on the same model. Route to the cheapest model that does the job well, and escalate one tier only if it fails or turns out riskier:

| Model | Use for |
|---|---|
| Haiku | checks, lookups, status/CI watching, waiting, log scans, mechanical edits |
| Sonnet | routine code, rebases, failing-test fixes, docs, migrations with a clear spec |
| Opus | hard debugging, architecture, production changes, security, anything risky or irreversible |
| Fable | UI and design work |

## Layout

```
.claude/skills/resume-session/SKILL.md   the resume skill
.claude/skills/list-sessions/SKILL.md    which sessions to resume (/list-sessions)
.coordination/handoffs/live/             protocol (README.md) + example.md
.coordination/sessions/                  one file per session + log.md
.coordination/sessions/paused/           <account>.md lists written at each pause
bin/handoff-state.sh                     pause/resume stamping
bin/list-sessions.mjs                    print an account's paused-sessions list
templates/AGENTS.md                      team rules to append
examples/                                launchd + systemd wiring
test/handoff-state.test.sh               sh test/handoff-state.test.sh
```

## License

MIT
