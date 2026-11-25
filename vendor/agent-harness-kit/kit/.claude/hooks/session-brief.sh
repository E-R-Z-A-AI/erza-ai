# Bash port of session-brief.ps1: the lines a session needs before it reads anything.
HK_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
. "$HK_ROOT/.claude/scripts/workflow/bash/core.sh" || exit 0
. "$HK_ROOT/.claude/scripts/workflow/bash/tasks.sh" || exit 0
. "$HK_ROOT/.claude/scripts/workflow/bash/handoff.sh" || exit 0
. "$HK_ROOT/.claude/scripts/workflow/bash/log.sh" || exit 0
root=$(hk_full_path "$HK_ROOT")

fields=$(hk_json_fields session_id 2>/dev/null)
trim() { while IFS= read -r line; do [ -n "$line" ] || continue; if [ ${#line} -gt 140 ]; then printf '%s...\n' "${line:0:137}"; else printf '%s\n' "$line"; fi; done | head -n 8; }

echo 'SESSION BRIEF (.agents/HARNESS.md)'
echo '1. Product code changed: the Stop gate asks for a recorded check, `sh .claude/scripts/workflow/workflow verify -Execute` from the repository root (`workflow.ps1` under PowerShell).'
echo '2. A lesson or rule worth keeping goes to `workflow propose "<at most five lines>" -Session <this session>`, never straight into AGENTS.md or decisions/.'
echo '3. Work that remains goes in your own .agents/handoff/<stream>.md.'
echo 'Open streams (status  id  next):'
hk_handoff_show "$root" | trim | sed 's/^/  /'
if grep -q 'profile=full' "$root/.claude/harness-kit.version" 2>/dev/null; then
    echo 'Claimed tasks (`workflow.ps1 tasks claim <id>` before working one; a task claimed by another agent is theirs):'
    hk_claim_lines "$root" | trim | sed 's/^/  /'
fi
hk_write_scopes "$root"
if hooks=$(git -C "$root" rev-parse --git-path hooks 2>/dev/null); then
    hk_rooted "$hooks" || hooks="$root/$hooks"
    if ! grep -q 'agent-harness-kit commit-check' "$hooks/commit-msg" 2>/dev/null; then
        if [ ${#HK_S_WORKTREE[@]} -gt 0 ]; then
            echo 'WARNING: tasks are active but this clone has no commit hook, so a shell write or an agent without hooks reaches a commit unchecked - run workflow.ps1 commit-hook install.'
        else
            echo 'WARNING: this clone has no commit hook, so protected paths, credentials and decisions/ are checked only in CI - run workflow.ps1 commit-hook install.'
        fi
    else
        note=$(hk_shared_hooks_note "$root"); [ -z "$note" ] || echo "NOTE: $note."
    fi
fi
nested=$(hk_nested_repos "$root")
[ -z "$nested" ] || echo "WARNING: git repositories inside this folder keep their own index ($nested): route, verify, commit-check and the Stop check's view of shell edits do not see their files - install the kit inside each of them, or start the session in the one you work on."
hk_identity_fields "$(hk_field "$fields" session_id)"
hk_log "$root" session-brief start "$(hk_field "$fields" session_id)" ""
. "$(dirname "${BASH_SOURCE[0]}")/session-baseline.sh"
hk_baseline_set "$(hk_field "$fields" session_id)" "$root"
guess=''; [ -n "${HARNESS_AGENT:-}" ] || guess=' (HARNESS_AGENT, HARNESS_MODEL, HARNESS_SESSION, HARNESS_PARENT are unset, so this is a guess)'
echo "You are $(hk_format_identity "$HK_AGENT" "$HK_MODEL" "$HK_SESSION" "$HK_PARENT" "$HK_USER"); claims and accept evidence record it$guess."
command -v perl >/dev/null 2>&1 || echo 'Note: this machine runs the bash port without perl, so the completion gate is off.'
exit 0
