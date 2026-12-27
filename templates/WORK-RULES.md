# Work rules: maximum quality and speed on a decent usage

Why: every step of a session re-reads its whole context. In a measured half day of 14 busy sessions 44 % of the cost (API list price) was re-reading, 36 % writing the cache and 20 % the work itself, and most of the re-reading was started by messages between sessions. So: fewer and bigger steps, a smaller context, less chatter. Never fewer tests or checks. Measure your own: `claude-sessions burn`.

1. **Fewer steps.** Put everything you already know you need into ONE call: several shell steps in one script, independent calls side by side. Look, decide, change, test is 4 steps, not 15.
2. **Message another session only when it must act now**: something to review, a blocker, "it is live". No "taken", "agreed", "thanks", no status. Several points = one message. State goes into your handoff file; whoever needs it reads it there.
3. **Routine work of more than about 15 steps goes to an agent** with a short brief (paths, done-when) and a report of at most 15 lines. You read the report, not its files, and never do the same work beside it. A small change, one lookup or a message needs no agent.
4. **End an agent after its piece.** A new piece is a new agent; don't continue one above 150k context.
5. **Small results.** `head`, `tail`, `cut`, slices, `rg -m`. Text before pictures; a screenshot only as proof, at most 1000 px wide, opened once.
6. **No polling**, no "still running" turns. One background command per wait, then the next task.
7. **Don't stand still for long with open work.** The prompt cache expires (after an hour at most), and then the first step pays for the whole context again. Out of work = say "free" once and stay quiet.
8. **Don't pay twice for one check.** Small repairs of the same area that are ready at the same time may share one check run; never hold a finished one back to wait. No new head for a comment. Don't merge the main branch only to be fresh; do it at once when there is a conflict.
9. **Write it down before it is lost.** Update your handoff when a piece ends; compaction comes earlier now.
10. **One owner per task.** Look at the task list and the other sessions' files first; never build the same thing twice.

## Which agent

| Agent | Model, effort | For |
|---|---|---|
| `lookup` | Haiku, low | status, counts, lists, log scans; decides nothing |
| `builder` | Sonnet, high | code with a clear goal, repairs, tests, screen walks |
| `checker` | Opus, high | tries to prove a finished diff wrong before it ships |
| `designer` | Fable, high | new screens only, one round, then ends |

- Always name the agent or give model AND effort: without a model it runs on your own, usually the most expensive one.
- A real piece of work = builders side by side on parts that don't touch the same files, then ONE checker on the whole diff, then you decide. Each builder gets its own worktree and branch; you join them and the checker reads the joined diff.
- Money, security, permissions, migrations: you write the plan and the critical part yourself, and a checker always looks.
- One heavy run per session on the machine also counts for your agents.
