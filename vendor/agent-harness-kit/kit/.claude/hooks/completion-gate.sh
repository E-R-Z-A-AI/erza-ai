# Bash port of completion-gate.ps1: product files changed since SessionStart and no recorded check covers them -> block once.
HK_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
. "$HK_ROOT/.claude/scripts/workflow/bash/core.sh" || exit 0
here=$(dirname "${BASH_SOURCE[0]}")
. "$here/session-baseline.sh"
. "$HK_ROOT/.claude/scripts/workflow/bash/tasks.sh"
. "$HK_ROOT/.claude/scripts/workflow/bash/log.sh"
. "$HK_ROOT/.claude/scripts/workflow/bash/gate.sh"
root=$(hk_full_path "$HK_ROOT")

gate_open() {
    hk_log "$root" completion-gate fail-open "$session" '' "\"reason\":$(hk_json_string "$1")"
    [ -n "$2" ] && printf '{"systemMessage":%s}\n' "$(hk_json_string "Completion gate: $2")"
    exit 0
}

session=''
fields=$(hk_json_fields session_id stop_hook_active) || gate_open no-input 'the hook input was not JSON, so it let the stop through.'
session=$(hk_field "$fields" session_id)
[ "$(hk_field "$fields" stop_hook_active)" = true ] && { hk_log "$root" completion-gate release-active "$session" ''; exit 0; }
command -v perl >/dev/null 2>&1 || gate_open no-perl 'this machine runs the bash port without perl, which the gate needs to read scopes.json and the check records, so it let the stop through.'

since=$(hk_session_changes "$session" "$root") ||
    {
        if refusal=$(hk_parent_folder_refusal "$root"); then
            hk_log "$root" completion-gate block-parent-folder "$session" ''
            printf '{"decision":"block","reason":%s}\n' "$(hk_json_string "Completion gate: $refusal")"
            exit 0
        fi
        gate_open no-baseline 'no git baseline was recorded at SessionStart (not a git repository, or the session began before the kit was installed), so it cannot tell what changed and let the stop through.'
    }
base=$(hk_baseline_head "$session")

if [ -n "$since" ]; then
    hk_write_scopes "$root"
    outside=''; by=''
    for i in "${!HK_S_WORKTREE[@]}"; do
        hk_same "${HK_S_WORKTREE[$i]}" "$root" || continue
        while IFS= read -r p; do
            [ -n "$p" ] || continue
            hk_scope_allows "$i" "$p" && continue
            if hk_own_contract "$i" "$p" && [ -f "$root/$p" ] && before=$(git -C "$root" show "$base:$p" 2>/dev/null) &&
                hk_contract_state_change "$before" "$(cat "$root/$p")"; then continue; fi
            case $'\n'"$outside"$'\n' in *$'\n'"$p"$'\n'*) ;; *) outside="${outside:+$outside$'\n'}$p" ;; esac
            by=$(hk_union "$by" "${HK_S_PATHS[$i]}")
        done <<EOF
$since
EOF
    done
    if [ -n "$outside" ]; then
        hk_log "$root" completion-gate block-writes "$session" "$outside"
        count=$(printf '%s\n' "$outside" | grep -c .)
        list=$(printf '%s\n' "$outside" | head -n 12 | sed 's/^/  - /')
        [ "$count" -gt 12 ] && list="$list"$'\n'"  ... and $((count - 12)) more"
        reason="Blocked by $(hk_join ', ' "$by"): this session changed files outside the task's writes (files already changed
when the session started are not counted):
$list
Undo those changes, or if the task needs them, write the request under '## Scope request' in the task's REPORT.md,
set state: blocked, and stop. This blocks once; the commit check refuses these files too."
        printf '{"decision":"block","reason":%s}\n' "$(hk_json_string "$reason")"
        exit 0
    fi
fi

HK_TASK_ACCEPT=''
while IFS= read -r file; do
    [ -n "$file" ] || continue
    hk_read_contract "$file" "$root"
    case " claimed active review " in *" $(hk_lower "$HK_C_STATE") "*) ;; *) continue ;; esac
    [ -z "$HK_C_INVALID" ] && [ -n "$HK_C_ACCEPT" ] && [ -n "$HK_C_WORKTREE" ] && hk_same "$HK_C_WORKTREE" "$root" || continue
    while IFS= read -r p; do
        [ -n "$p" ] && hk_glob_match "$p" "$HK_C_WRITES" || continue
        while IFS= read -r command; do
            [ -n "$command" ] && HK_TASK_ACCEPT="$HK_TASK_ACCEPT$p"$'\t'"$HK_C_SCOPE/$HK_C_ID"$'\t'"$command"$'\n'
        done <<EOF
$HK_C_ACCEPT
EOF
    done <<EOF
$since
EOF
done < <(hk_contract_files "$root")
export HK_TASK_ACCEPT

verdict=$(printf '%s\n' "$since" | perl -e "$HK_GATE_PERL" "$root" "$base" "$(git -C "$root" rev-parse --verify -q HEAD 2>/dev/null)") ||
    gate_open error 'it could not evaluate this stop, so it let the stop through.'
kind=${verdict%%$'\n'*}; body=${verdict#*$'\n'}; [ "$kind" = "$verdict" ] && body=''
case "$kind" in
    pass*) hk_log "$root" completion-gate pass "$session" '' "\"reason\":$(hk_json_string "${kind#pass }")" ;;
    no-check) if hk_session_noted "$session" no-check; then gate_open no-check-configured ''; else gate_open no-check-configured "$body"; fi ;;
    block*)
        paths=${body%%$'\n\n'*}; reason=${body#*$'\n\n'}
        hk_log "$root" completion-gate block "$session" "$paths" "\"failed\":${kind#block }"
        printf '{"decision":"block","reason":%s}\n' "$(hk_json_string "$reason")" ;;
esac
exit 0
