# Bash port of guard-edits.ps1: a task write outside the contract is denied, a protected path asks the user, the rest
# is context. The commit check and the completion gate enforce from git state.
HK_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
. "$HK_ROOT/.claude/scripts/workflow/bash/core.sh" || exit 0
. "$HK_ROOT/.claude/scripts/workflow/bash/tasks.sh" || exit 0
. "$(dirname "${BASH_SOURCE[0]}")/edit-paths.sh" || exit 0
. "$HK_ROOT/.claude/scripts/workflow/bash/log.sh" || exit 0
. "$HK_ROOT/.claude/scripts/workflow/bash/protected.sh" || exit 0
root=$(hk_full_path "$HK_ROOT")

fields=$(hk_json_fields tool_name tool_input.file_path tool_input.notebook_path tool_input.path tool_input.command tool_input.old_string tool_input.new_string tool_input.content cwd session_id) ||
    { hk_log "$root" guard-edits fail-open '' '' '"reason":"no-input"'; exit 0; }
session=$(hk_field "$fields" session_id)
paths=$(hk_edited_paths "$fields" "$root")

notes=(); kinds=''
note() { notes+=("$2"); case " $kinds " in *" $1 "*) ;; *) kinds="${kinds:+$kinds }$1" ;; esac; }

# Protected paths from scopes.json (protectedPaths), the defaults when it names none.
mine=()
while IFS= read -r norm; do [ -n "$norm" ] && hk_under "$norm" "$root" && mine+=("${norm:$((${#root} + 1))}"); done <<EOF
$paths
EOF
if [ ${#mine[@]} -gt 0 ] && command -v perl >/dev/null 2>&1; then
    found=$(perl -MJSON::PP -e "$HK_PROTECTED_PERL" "$root/.agents/harness/scopes.json" "${mine[@]}")
    while IFS=$'\t' read -r rel reasons; do
        [ -n "$reasons" ] && note protected "Note: '$root/$rel' is $reasons; edit it only when the user asked for it, never print its values, and know that the commit check refuses it without an Approved-by: trailer."
    done <<EOF
$found
EOF
fi

hk_write_scopes "$root"
count=$(printf '%s\n' "$paths" | grep -c .)
while IFS= read -r norm; do
    [ -n "$norm" ] || continue
    for i in "${!HK_S_WORKTREE[@]}"; do
        wt=${HK_S_WORKTREE[$i]}
        hk_under "$norm" "$wt" || continue
        by=$(hk_join ', ' "${HK_S_PATHS[$i]}")
        writes=$(hk_join ', ' "${HK_S_WRITES[$i]}")
        relative=${norm:$((${#wt} + 1))}
        real_root=$(hk_real_path "$wt")
        real=$(hk_real_path "$norm")
        if ! hk_same "$real" "$real_root/$relative"; then
            where=''
            hk_under "$real" "$real_root" && where=${real:$((${#real_root} + 1))}
            if [ -z "$where" ] || ! hk_glob_match "$where" "${HK_S_WRITES[$i]}"; then
                note task-writes "Blocked by $by: '$relative' resolves through a link to '${where:-$real}', outside this task's writes ($writes)."
            fi
            continue
        fi
        hk_scope_allows "$i" "$relative" && continue
        if [ -n "${HK_S_INVALID[$i]}" ]; then
            note task-writes "Blocked by ${HK_S_CONTRACT[$i]}: the contract cannot be parsed (${HK_S_INVALID[$i]}), so this task's writes are unknown; fix the contract first."
            continue
        fi
        if hk_own_contract "$i" "$relative"; then
            if [ "$count" -eq 1 ]; then
                if old=$(hk_field "$fields" tool_input.old_string) && new=$(hk_field "$fields" tool_input.new_string); then
                    hk_contract_state_change "$old" "$new" && continue
                elif new=$(hk_field "$fields" tool_input.content); then
                    old=''; [ -f "$norm" ] && old=$(cat "$norm")
                    hk_contract_state_change "$old" "$new" && continue
                fi
            fi
            note task-writes "Blocked by $by: '$relative' is this task's own contract; the task may change only its state (blocked, claimed, active, review). Any other change is blocked here, and the completion gate and the commit check refuse it too. A wrong scope goes under '## Scope request' in REPORT.md."
            continue
        fi
        folder=$(printf '%s\n' "${HK_S_FOLDERS[$i]}" | head -n 1)
        note task-writes "Blocked by $by: '$relative' is outside this task's writes ($writes). The completion gate and the commit check refuse it too; if the task needs it, write '## Scope request' in $folder/REPORT.md, set state: blocked, and stop."
    done
done <<EOF
$paths
EOF

if [ ${#notes[@]} -eq 0 ]; then hk_log "$root" guard-edits silent "$session" "$paths"; exit 0; fi
klist=''; for k in $kinds; do klist="${klist:+$klist,}\"$k\""; done
text="${notes[*]}"
decision=warn; extra=
if [[ " $kinds " == *" task-writes "* ]]; then decision=deny; elif [[ " $kinds " == *" protected "* ]]; then decision=ask; fi
[ "$decision" != warn ] && extra=",\"permissionDecision\":\"$decision\",\"permissionDecisionReason\":$(hk_json_string "$text")"
hk_log "$root" guard-edits "$decision" "$session" "$paths" "\"kinds\":[$klist]"
printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","additionalContext":%s%s}}\n' "$(hk_json_string "$text")" "$extra"
exit 0
