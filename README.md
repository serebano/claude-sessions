# claude-sessions

A small kit that lets several Claude Code sessions (separate config dirs such as `~/.claude-0` ... `~/.claude-6`, optionally Codex too) work in **one workspace as a team**, and lets any session **resume another's in-flight work** when it pauses, for example on a usage limit.

It also shows **where their usage goes** and makes it last.

Codex can work along as a **second team**: Claude plans, checks and integrates, Codex builds in parallel behind a wall.

Plain files, five skills and four agents. No daemon, no service, no dependencies beyond POSIX `sh`.

## Why

Parallel sessions collide: two edit the same branch, three start heavy builds, one hits its usage limit mid-task and its context is lost. This kit gives them:

- shared **team rules** (`AGENTS.md` snippet): who holds what, one heavy run each, a FIFO ship queue;
- a per-session **handoff file** that is complete enough for a stranger to continue the work;
- a **`/resume-session <name>`** skill that takes over those tasks safely (with a lock).

## Install and update

```sh
git clone https://github.com/serebano/claude-sessions && cd claude-sessions   # later: git pull
node bin/claude-sessions.mjs install
```

This copies the version into `~/.claude-sessions/versions/<version>` and links the five skills and the four agents into **every** account on the machine (`~/.claude`, `~/.claude-0`, `~/.claude-1`, ...). All accounts share the same files, so they can't drift apart. A skill folder of the same name that was there before is kept in `~/.claude-sessions/replaced/`; an agent file of your own with the same name stays in use. Sessions that are open during the update may need a restart to see new skills and agents.

Check it any time (exit code 1 when an account differs):

```sh
node ~/.claude-sessions/current/bin/claude-sessions.mjs version
```

New workspace: copy `.coordination/` and append `templates/AGENTS.md` to your `AGENTS.md`. For pausing by a usage monitor also copy `bin/handoff-state.sh` to `.coordination/bin/`.

It is also a Claude Code plugin (`.claude-plugin/plugin.json`); installed that way the commands carry the plugin's name in front.

## Move all sessions to another account

In the new account, from the workspace:

```
/resume-all-sessions claude0            # all of them
/resume-all-sessions claude0 billing seo # only these
```

Each old session starts again as `<new account>-<role>` in its own `screen`, with **Remote Control on** (you see it in the Claude app), and takes over with `/resume-session <old name>`. What runs already is skipped. The list is the one of `/list-sessions claude0`; without it, the names come from the old account's transcripts of the last 14 days.

**Permission prompts.** By default the new sessions ask as usual. `--bypass` starts them with `--dangerously-skip-permissions`: no prompt at all, every command runs. To make that your saved choice, for every account on the machine: `node bin/claude-sessions.mjs install --bypass-permissions` (a copy of each changed `settings.json` is kept). Use it only on a machine and with content you trust.

Needs `screen` (on macOS by default), Node, a signed-in account and a workspace folder that was opened there once. Every command shows a session as `name (its folder)`. Each session starts in the folder its old session was started in; another folder than the workspace must also have been opened (trusted) once in the new account.

**Same folder, other sign-in.** With one config dir, type `/login` in your window and then:

```
/resume-all-sessions here            # every live background session goes on, with its conversation
/resume-all-sessions here --fresh    # from the handoff files, with an empty context: cheaper on the new account
```

Sessions keep the old sign-in until they start again. The first turn of a long conversation on a new account pays for its whole context once; `--fresh` avoids that.

## Work together with Codex

Type `/work-with-codex`, or move everything and connect it in one go: `/resume-all-sessions claude0 --codex`. To make it your saved choice: `node bin/claude-sessions.mjs install --codex`.

| Command (`cs codex ...`) | What it does |
|---|---|
| `check` | Installed, signed in, usage left, how many tasks at once |
| `copy <copy> --repo <path> --ref <branch>` | A clone of its own on a new branch; it cannot push |
| `start <task> --copy <copy> --file <brief.md> --effort medium` | Starts the task. It runs by itself, also when the Claude session ends |
| `status`, `wait <task>`, `answer <task>` | What runs; one command that ends when a task ends; answer, commits and changed files |
| `start <new> --continue <task> --file <findings.md>` | Repairs in the same conversation |
| `take <task> --owner <me>`, `stop <task>` | Take over a task of another session; end one |

All accounts of one user share the work room (`~/.claude-sessions/codex`, or `install --codex-room=/path`), so after a change of account the new session sees the running tasks and reads their answers. Rules of your project for every brief: `.coordination/codex-rules.md`.

**The wall (macOS).** Codex reads and writes its own copy; your home folder, other folders, local ports, Docker, keys in the environment, AppleScript, `ssh`, `sudo` and the keychain tool are closed. Its own sign-in folder and the internet stay open, and the programs of the system can be read: it keeps a willing helper in its place, it is not made for hostile code. Give more to read with `--read <folder>`. On Linux Codex's own sandbox is used; it protects writing, not reading.

Requests for permission always get a "no": nobody watches such a task. How to share the work, write a brief and check an answer is in `skills/work-with-codex/SKILL.md`.

## Make the usage last

Type `/save-usage` in the main session, or use the parts (`cs` = `node ~/.claude-sessions/current/bin/claude-sessions.mjs`):

| Command | What it does |
|---|---|
| `cs burn claude0 --hours=24` | Where the usage goes: re-reading, cache, output; per session, model and context size; what started the turns. Only reads transcripts |
| `cs tune claude0` (or `all`) | Compacts contexts at a window of 220k (a little before it is full) instead of far later. `--dry-run` shows it, `--undo` puts the old values back. For sessions started from now on |
| `cs tune claude0 --ultracode=on --workflow-size=small` | Workflows on every real task, small ones. More thorough, and uses **more** |
| `cs live claude0 --compact=220k --ultracode=on` | The same in sessions that already run (`--effort-up`: one effort level higher, this session only). Skips a session where a question or a draft is open. The window is also saved for later sessions; `tune --undo` knows the old one |
| `cs report --save` | Coloured progress report: % per area, usage %, change since the last one. Data: `.coordination/ledger/`, see `templates/ledger.example.json` |

`templates/WORK-RULES.md` holds the ten rules for the sessions themselves. In the half day they come from, 14 sessions spent 44 % of the cost (at API list price) on re-reading their own context, 36 % on writing it to the cache and 20 % on the work, and messages between sessions started most of the turns. Your numbers will differ: measure before and after.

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

The four agents carry model and effort with them: `lookup` (Haiku, low), `builder` (Sonnet, high), `checker` (Opus, high), `designer` (Fable, high). `lookup` and `checker` get only Read, Grep, Glob and Bash. That matters for the usage too: in one account with many connectors every agent started at about 65k tokens, mostly the list of tools. If yours has many, copy `builder` and `designer` to the project's `.claude/agents/` and add `disallowedTools: mcp__<server>, ...` for the servers they never need.

Prefix every task title (and its handoff block, session-file heading and helper label) with the model that runs it, e.g. `Sonnet 5.5 · Rebase the docs lane`. A resumer then re-launches each helper on the same model. Route to the cheapest model that does the job well, and escalate one tier only if it fails or turns out riskier:

| Model | Use for |
|---|---|
| Haiku | checks, lookups, status/CI watching, waiting, log scans, mechanical edits |
| Sonnet | routine code, rebases, failing-test fixes, docs, migrations with a clear spec |
| Opus | hard debugging, architecture, production changes, security, anything risky or irreversible |
| Fable | UI and design work |

## Layout

```
skills/                     resume-session, list-sessions, resume-all-sessions, save-usage, work-with-codex
agents/                     lookup, builder, checker, designer
bin/claude-sessions.mjs     resume-all, codex, install, version, burn, report, tune, live
bin/codex.mjs               tasks for Codex
bin/handoff-state.sh        pause/resume stamping
templates/AGENTS.md         team rules to append
templates/WORK-RULES.md     how sessions work fast on little usage
.coordination/              handoff protocol, session files, paused lists
examples/                   launchd + systemd wiring
test/                       sh test/<name>.test.sh
```

## License

MIT
