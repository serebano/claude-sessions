# Handoff · claude-0
Updated: 2026-03-04T10:45Z
State: PAUSED (usage 95% 5h, resumes 2026-03-04T13:10Z) since 2026-03-04T10:46Z - /resume-session claude-0 in another session
Usage dir: ~/.claude-0

## T1 · Opus 5.5 · Fix flaky checkout test in acme/web
- Status: blocked-ci
- Owner: claude-0
- Taken over by: -
- Lane / worktree / PR: lane/flaky-checkout · .worktrees/flaky-checkout · acme/web#128
- Session file: .coordination/sessions/claude-0-flaky-checkout.md
- Next: re-run the `e2e` job on the PR head; if it fails again, read the trace and fix the race in `cart.test.ts`, else mark the PR ready to ship.
- Done when: acme/web#128 merged and the `e2e` job green on main.

## T2 · Sonnet 5.5 · Bump docs for the v2 API
- Status: running
- Owner: claude-0
- Taken over by: -
- Lane / worktree / PR: lane/docs-v2 · .worktrees/docs-v2 · acme/docs#42
- Session file: .coordination/sessions/claude-0-docs-v2.md
- Next: update the three remaining pages listed in the PR description, push, request review.
- Done when: acme/docs#42 merged.

## T3 · Haiku 5.5 · Watch CI on acme/api#310
- Status: waiting-ci
- Owner: claude-0
- Taken over by: -
- Lane / worktree / PR: lane/api-rate-limit · .worktrees/api-rate-limit · acme/api#310
- Session file: .coordination/sessions/claude-0-api-rate-limit.md
- Next: when checks finish, report green/red to the owner; do not merge.
- Done when: checks finished and reported.
