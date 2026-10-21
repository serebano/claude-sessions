# Live handoffs: pause and resume across sessions

Every session (`claude-0`, `claude-1`, `codex`, ...) keeps **one** file here, `<session>.md`. It lists the work that session has in flight, written so a *different* session can pick it up cold. When a session pauses (usage limit, crash, owner closes it), the owner opens any other session and types:

    /resume-session claude-0          # or: resume claude-0

That session follows `.claude/skills/resume-session/SKILL.md`.

## File format (`<session>.md`)

```
# Handoff · <session>
Updated: <UTC ISO>
State: ACTIVE | PAUSED (<reason>, resumes <UTC>) | IDLE
Usage dir: ~/.claude-N            # so the resumer can check that session's limits

## T1 · <Model> · <title>          # model prefix, same as the task title
- Status: running | waiting-<what> | blocked-<what> | done
- Owner: <session>                  # who is driving it right now
- Taken over by: -                  # set by the resumer: "<session> at <UTC>"
- Lane / worktree / PR: <branch> · <path> · <repo>#<n>
- Session file: .coordination/sessions/<file>.md
- Next: <the single next concrete step>
- Done when: <verifiable end state>
```

See `example.md`.

## Rules

1. **Write before you start, update when it changes.** Add a task block when you start a task or a helper; update Status/Next when it moves. Set `Status: done` when verified. Delete done blocks after a day.
2. **Background helpers die with their session.** A resumer cannot continue a helper's transcript. The block must hold enough (lane, PR, next step, done-when) to redo the step from git/forge state.
3. **Takeover is a lock.** The resumer writes `Taken over by:` on each block it takes, and `Owner:` becomes the resumer. When the original session wakes, it reads its own file first and does **not** touch blocks taken over by someone else. It only adds a note or messages the new owner.
4. **Hand back.** When the resumer finishes a block it sets `Status: done`. If the original session is back and wants the task again, the two agree by message and `Owner` changes back.
5. **Model routing still applies.** The resumer re-launches each helper with the model named in the block title.
6. **Pause stamping.** `bin/handoff-state.sh <session> pause|resume` rewrites the `State:` line. Wire it to a usage monitor (see the repo README) or run it by hand.
