#!/bin/sh
# Usage: handoff-state.sh <session> pause|resume
#
# Stamps the "State:" line of .coordination/handoffs/live/<session>.md so other
# sessions can see that <session> paused (or is active again), and appends one
# line to .coordination/sessions/log.md. Designed to be called by a usage
# monitor via --on-pause / --on-resume, but works from anywhere.
#
# Workspace root: $CLAUDE_SESSIONS_ROOT, else the parent of this script's dir.
# Optional env (set by compatible monitors):
#   CLAUDE_USAGE_PERCENT, CLAUDE_USAGE_REASON, CLAUDE_USAGE_RESUMES_AT

session=$1
action=$2
[ -n "$session" ] && [ -n "$action" ] || { echo "usage: $0 <session> pause|resume" >&2; exit 2; }

if [ -n "$CLAUDE_SESSIONS_ROOT" ]; then
  root=$CLAUDE_SESSIONS_ROOT
else
  root=$(cd "$(dirname "$0")/.." && pwd)
fi

f="$root/.coordination/handoffs/live/$session.md"
[ -f "$f" ] || exit 0

now=$(date -u +%Y-%m-%dT%H:%MZ)
case "$action" in
  pause)
    st="PAUSED (usage ${CLAUDE_USAGE_PERCENT:-?}% ${CLAUDE_USAGE_REASON:-limit}, resumes ${CLAUDE_USAGE_RESUMES_AT:-?}) since $now - /resume-session $session in another session" ;;
  resume)
    st="ACTIVE (resumed $now)" ;;
  *) echo "unknown action: $action" >&2; exit 2 ;;
esac

# Escape characters special in a sed replacement (\ & and our | delimiter).
esc=$(printf '%s' "$st" | sed -e 's/[\\&|]/\\&/g')

tmp="$f.tmp.$$"
sed -e "s|^State: .*|State: $esc|" "$f" > "$tmp" && mv "$tmp" "$f" || { rm -f "$tmp"; exit 1; }

mkdir -p "$root/.coordination/sessions"
printf -- '- %s usage-monitor: %s %s\n' "$now" "$session" "$action" >> "$root/.coordination/sessions/log.md"
