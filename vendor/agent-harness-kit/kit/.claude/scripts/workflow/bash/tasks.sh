# Task contracts, claims and the write scopes they put in force: the bash port of tasks/TaskContracts.ps1,
# tasks/TaskClaims.ps1 and coordination/SharedState.ps1, for the decisions the writes guard makes.

HK_ACTIVE_STATES=' claimed active review blocked '

# ConvertTo-GlobRegex as an ERE, matched case-insensitively: ** across folders, * and ? within one.
hk_glob_regex() {
    local g=${1//\\//} re='' c i=0
    while [ -n "$g" ] && { [ "${g:0:1}" = . ] || [ "${g:0:1}" = / ]; }; do g=${g:1}; done
    while [ $i -lt ${#g} ]; do
        c=${g:$i:1}
        if [ "${g:$i:3}" = '**/' ]; then re="$re(.*/)?"; i=$((i + 3)); continue; fi
        if [ "${g:$i:2}" = '**' ]; then re="$re.*"; i=$((i + 2)); continue; fi
        case "$c" in
            '*') re="$re[^/]*" ;;
            '?') re="$re." ;;
            '.'|'['|']'|'('|')'|'+'|'{'|'}'|'|'|'^'|'$'|'\') re="$re\\$c" ;;
            *) re="$re$c" ;;
        esac
        i=$((i + 1))
    done
    printf '^%s$' "$re"
}

# Test-GlobMatch: the path against globs given one per line.
hk_glob_match() {
    local p=${1//\\//} globs=$2 g re r=1 restore
    while [ -n "$p" ] && { [ "${p:0:1}" = . ] || [ "${p:0:1}" = / ]; }; do p=${p:1}; done
    shopt -q nocasematch && restore=1; shopt -s nocasematch
    while IFS= read -r g; do
        [ -n "$g" ] || continue
        re=$(hk_glob_regex "$g")
        if [[ $p =~ $re ]]; then r=0; break; fi
    done <<EOF
$globs
EOF
    [ -n "$restore" ] || shopt -u nocasematch
    return $r
}

# ConvertFrom-TaskContract into HK_C_* variables. Never fails: what cannot be read is in HK_C_INVALID.
hk_read_contract() {
    local file=$1 root=$2 line key value first=1 inside=0 seen_end=0 problems=''
    HK_C_ID=''; HK_C_SCOPE=''; HK_C_STATE=''; HK_C_WORKTREE=''; HK_C_WRITES=''; HK_C_BUDGET=''; HK_C_INVALID=''; HK_C_ACCEPT=''
    local dir=${file%/*}
    HK_C_FOLDER=${dir#"$root"}; HK_C_FOLDER=${HK_C_FOLDER#/}
    HK_C_PATH="$HK_C_FOLDER/CONTRACT.md"
    if [ ! -r "$file" ]; then HK_C_INVALID="unreadable: $file"; return 0; fi
    while IFS= read -r line || [ -n "$line" ]; do
        line=${line%$'\r'}
        if [ $first -eq 1 ]; then
            first=0; line=${line#$'\xef\xbb\xbf'}
            [ "$line" = '---' ] && { inside=1; continue; }
            break
        fi
        if [ $inside -eq 1 ]; then
            case "$line" in ---*) seen_end=1; break ;; esac
            if [[ $line =~ ^([A-Za-z_]+):[[:space:]]*(.*)$ ]]; then
                key=${BASH_REMATCH[1]}; value=${BASH_REMATCH[2]}
                case "$key" in *[A-Z]*) key=$(hk_lower "$key") ;; esac
                value=$(printf '%s' "$value" | sed -E 's/[[:space:]]+#.*$//; s/^[[:space:]]+//; s/[[:space:]]+$//')
                case "$key" in
                    id) HK_C_ID=$value ;; scope) HK_C_SCOPE=$value ;; state) HK_C_STATE=$value ;;
                    worktree) HK_C_WORKTREE=$value ;; writes) HK_C_WRITES=$value ;; context_budget) HK_C_BUDGET=$value ;;
                esac
            fi
        fi
    done < "$file"
    if [ $seen_end -eq 0 ]; then HK_C_ID=''; HK_C_SCOPE=''; HK_C_STATE=''; HK_C_WORKTREE=''; HK_C_WRITES=''; HK_C_BUDGET=''; fi
    HK_C_WORKTREE=${HK_C_WORKTREE//\\//}
    while [ "${HK_C_WORKTREE%/}" != "$HK_C_WORKTREE" ]; do HK_C_WORKTREE=${HK_C_WORKTREE%/}; done
    HK_C_WRITES=$(hk_list "$HK_C_WRITES")
    # The fields a task must not change live in contract.json beside CONTRACT.md since 2.0.0.
    if [ -f "$dir/contract.json" ]; then
        local json
        if json=$(hk_json_fields writes accept < "$dir/contract.json"); then HK_C_WRITES=$(hk_field "$json" writes); HK_C_ACCEPT=$(hk_field "$json" accept)
        else problems="contract.json is not valid JSON"; fi
    fi
    if [ -n "$HK_C_BUDGET" ] && ! hk_is_int32 "$HK_C_BUDGET"; then problems="context_budget '$HK_C_BUDGET' is not a whole number"; fi
    HK_C_INVALID=$problems
}

# A frontmatter list ([a, "b", 'c']) one item per line.
hk_list() {
    local raw=$1 item out=''
    while [ -n "$raw" ] && { [ "${raw:0:1}" = '[' ] || [ "${raw:0:1}" = ']' ]; }; do raw=${raw:1}; done
    while [ -n "$raw" ] && { [ "${raw: -1}" = '[' ] || [ "${raw: -1}" = ']' ]; }; do raw=${raw%?}; done
    local IFS=,
    for item in $raw; do
        item=$(printf '%s' "$item" | sed -E "s/^[[:space:]]+//; s/[[:space:]]+\$//; s/^[\"']+//; s/[\"']+\$//")
        [ -n "$item" ] && out="$out$item"$'\n'
    done
    printf '%s' "${out%$'\n'}"
}

hk_is_int32() {
    local v=$1 digits
    [[ $v =~ ^[+-]?[0-9]+$ ]] || return 1
    digits=${v#[+-]}; while [ "${digits:0:1}" = 0 ] && [ ${#digits} -gt 1 ]; do digits=${digits:1}; done
    [ ${#digits} -lt 10 ] && return 0
    [ ${#digits} -gt 10 ] && return 1
    if [ "${v:0:1}" = - ]; then [[ ! $digits > 2147483648 ]]; else [[ ! $digits > 2147483647 ]]; fi
}

hk_contract_files() {
    local root=$1
    [ -d "$root/.agents/tasks" ] || return 0
    find "$root/.agents/tasks" -name CONTRACT.md -type f 2>/dev/null | grep -v -e '/_TEMPLATE/' -e '/done/' | LC_ALL=C sort
}

hk_shared_state_dir() {
    local root=$1 common
    common=$(git -C "$root" rev-parse --git-common-dir 2>/dev/null)
    if [ $? -eq 0 ] && [ -n "$common" ]; then
        hk_rooted "$common" || common="$root/$common"
        printf '%s/agent-harness' "$(hk_full_path "$common")"
    else
        printf '%s/agent-harness-%s/agent-harness' "${TMPDIR:-/tmp}" "$(hk_sha256 "$(hk_lower "$root")" | cut -c1-16)"
    fi
}

# hk_shared_state_dir into HK_SHARED_DIR, asked of git once per root and process.
hk_shared_cache() {
    [ "${HK_SHARED_ROOT:-}" = "$1" ] && return 0
    HK_SHARED_DIR=$(hk_shared_state_dir "$1"); HK_SHARED_ROOT=$1
}

# Every claim lease as HK_CLAIMS: one record per line, fields separated by \x1f:
# key, contract, folder, worktree, writes (\x1e between items), source, agent, model, session, parent, user, acquired, expires, token
hk_read_claims() {
    local root=$1 dir file fields d writes live
    HK_CLAIMS=''
    hk_shared_cache "$root"
    dir="$HK_SHARED_DIR/claims"
    [ -d "$dir" ] || return 0
    while IFS= read -r file; do
        [ -n "$file" ] || continue
        fields=$(hk_json_fields token expires acquired data.task data.contract data.folder data.worktree data.writes data.source owner.agent owner.model owner.session owner.parent owner.user < "$dir/$file") || continue
        hk_field "$fields" token >/dev/null || continue
        hk_field "$fields" data.task >/dev/null || hk_field "$fields" data.worktree >/dev/null || continue
        writes=$(hk_field "$fields" data.writes)
        d_source=$(hk_field "$fields" data.source); d_contract=$(hk_field "$fields" data.contract)
        if [ -n "$d_source" ] && [ -n "$d_contract" ] && [ -f "$d_source/$d_contract" ]; then
            hk_read_contract "$(hk_full_path "$d_source/$d_contract")" "$(hk_full_path "$d_source")"
            if [ -z "$HK_C_INVALID" ] && [ -n "$HK_C_WRITES" ]; then writes=$HK_C_WRITES; fi
        fi
        HK_CLAIMS="$HK_CLAIMS$(hk_field "$fields" data.task)"$'\x1f'"$d_contract"$'\x1f'"$(hk_field "$fields" data.folder)"$'\x1f'"$(hk_field "$fields" data.worktree)"$'\x1f'"${writes//$'\n'/$'\x1e'}"$'\x1f'"$d_source"$'\x1f'"$(hk_field "$fields" owner.agent)"$'\x1f'"$(hk_field "$fields" owner.model)"$'\x1f'"$(hk_field "$fields" owner.session)"$'\x1f'"$(hk_field "$fields" owner.parent)"$'\x1f'"$(hk_field "$fields" owner.user)"$'\x1f'"$(hk_field "$fields" acquired)"$'\x1f'"$(hk_field "$fields" expires)"$'\x1f'"$(hk_field "$fields" token)"$'\n'
    done < <(ls "$dir" 2>/dev/null | grep '\.json$' | LC_ALL=C sort)
}

# Get-TaskWriteScopes into parallel arrays HK_S_WORKTREE, HK_S_WRITES (newline-separated), HK_S_FOLDERS,
# HK_S_PATHS (", "-joined), HK_S_INVALID, HK_S_CONTRACT. Valid entries are unioned per worktree, first seen first;
# a contract that does not parse is a scope of its own.
hk_write_scopes() {
    local root=$1 file i found rec IFS_SAVE
    HK_S_WORKTREE=(); HK_S_WRITES=(); HK_S_FOLDERS=(); HK_S_PATHS=(); HK_S_INVALID=(); HK_S_CONTRACT=()
    local inv_wt=() inv_problem=() inv_path=() e_wt=() e_writes=() e_folder=() e_path=()
    while IFS= read -r file; do
        [ -n "$file" ] || continue
        hk_read_contract "$file" "$root"
        case "$HK_ACTIVE_STATES" in *" $(hk_lower "$HK_C_STATE") "*) ;; *) continue ;; esac
        [ -n "$HK_C_STATE" ] && [ -n "$HK_C_WORKTREE" ] || continue
        if [ -n "$HK_C_INVALID" ]; then inv_wt+=("$HK_C_WORKTREE"); inv_problem+=("$HK_C_INVALID"); inv_path+=("$HK_C_PATH"); continue; fi
        e_wt+=("$HK_C_WORKTREE"); e_writes+=("$HK_C_WRITES"); e_folder+=("$HK_C_FOLDER"); e_path+=("$HK_C_PATH")
    done < <(hk_contract_files "$root")
    hk_read_claims "$root"
    while IFS= read -r rec; do
        [ -n "$rec" ] || continue
        local f_key f_contract f_folder f_wt f_writes f_source f_agent
        IFS=$'\x1f' read -r f_key f_contract f_folder f_wt f_writes f_source f_agent _ <<EOF
$rec
EOF
        [ -n "$f_wt" ] || continue
        e_wt+=("$f_wt"); e_writes+=("${f_writes//$'\x1e'/$'\n'}"); e_folder+=("$f_folder"); e_path+=("$f_contract (claimed by $f_agent)")
    done <<EOF
$HK_CLAIMS
EOF
    for i in "${!e_wt[@]}"; do
        found=-1
        local j
        for j in "${!HK_S_WORKTREE[@]}"; do hk_same "${HK_S_WORKTREE[$j]}" "${e_wt[$i]}" && { found=$j; break; }; done
        if [ $found -lt 0 ]; then
            found=${#HK_S_WORKTREE[@]}
            HK_S_WORKTREE[$found]=${e_wt[$i]}; HK_S_WRITES[$found]=''; HK_S_FOLDERS[$found]=''; HK_S_PATHS[$found]=''; HK_S_INVALID[$found]=''; HK_S_CONTRACT[$found]=''
        fi
        HK_S_WRITES[$found]=$(hk_union "${HK_S_WRITES[$found]}" "${e_writes[$i]}")
        HK_S_FOLDERS[$found]=$(hk_union "${HK_S_FOLDERS[$found]}" "${e_folder[$i]}")
        HK_S_PATHS[$found]=$(hk_union "${HK_S_PATHS[$found]}" "${e_path[$i]}")
    done
    for i in "${!inv_wt[@]}"; do
        found=${#HK_S_WORKTREE[@]}
        HK_S_WORKTREE[$found]=${inv_wt[$i]}; HK_S_WRITES[$found]=''; HK_S_FOLDERS[$found]=''; HK_S_PATHS[$found]=${inv_path[$i]}
        HK_S_INVALID[$found]=${inv_problem[$i]}; HK_S_CONTRACT[$found]=${inv_path[$i]}
    done
}

# Newline lists: the first, then items of the second it lacks.
hk_union() {
    local out=$1 item
    while IFS= read -r item; do
        [ -n "$item" ] || continue
        case $'\n'"$out"$'\n' in *$'\n'"$item"$'\n'*) ;; *) out="${out:+$out$'\n'}$item" ;; esac
    done <<EOF
$2
EOF
    printf '%s' "$out"
}

hk_join() { local sep=$1 list=$2; printf '%s' "${list//$'\n'/$sep}"; }

# Test-ScopeAllows for scope $1 and a worktree-relative path; the task's own CONTRACT.md is not part of its folder.
hk_scope_allows() {
    local i=$1 relative=$2 folder
    if [ -n "${HK_S_INVALID[$i]}" ]; then
        hk_same "$relative" "${HK_S_CONTRACT[$i]}" || hk_same "$relative" "${HK_S_CONTRACT[$i]%CONTRACT.md}contract.json"; return
    fi
    while IFS= read -r folder; do
        [ -n "$folder" ] && hk_same "$relative" "$folder/contract.json" && return 1
    done <<EOF
${HK_S_FOLDERS[$i]}
EOF
    if ! hk_own_contract "$i" "$relative"; then
        while IFS= read -r folder; do
            [ -n "$folder" ] && hk_under "$relative" "$folder" && return 0
        done <<EOF
${HK_S_FOLDERS[$i]}
EOF
    fi
    hk_glob_match "$relative" "${HK_S_WRITES[$i]}"
}

hk_own_contract() {
    local folder
    while IFS= read -r folder; do
        [ -n "$folder" ] && hk_same "$2" "$folder/CONTRACT.md" && return 0
    done <<EOF
${HK_S_FOLDERS[$1]}
EOF
    return 1
}

# Test-ContractStateChange: $1 before, $2 after; only the state (to one that keeps the guard on) and a new worktree line.
hk_contract_state_change() {
    local before after st drop='^(state|worktree):'
    before=$(printf '%s\n' "$1" | tr -d '\r'); after=$(printf '%s\n' "$2" | tr -d '\r')
    printf '%s\n' "$before" | grep -q '^worktree:' && drop='^state:'
    while IFS= read -r st; do
        [ -n "$st" ] || continue
        st=$(hk_lower "$(printf '%s' "$st" | sed -E 's/^state:[[:space:]]*//; s/[[:space:]]+#.*$//; s/[[:space:]]+$//')")
        case "$HK_ACTIVE_STATES" in *" $st "*) ;; *) return 1 ;; esac
    done <<EOF
$(printf '%s\n' "$after" | grep '^state:')
EOF
    [ "$(printf '%s\n' "$before" | grep -Ev "$drop")" = "$(printf '%s\n' "$after" | grep -Ev "$drop")" ]
}

# `tasks claims`: one line per claim, or "No claims.".
hk_claim_lines() {
    local rec key contract folder wt writes source agent model session parent user acquired expires token flag now count=0
    now=$(hk_now)
    hk_read_claims "$1"
    while IFS= read -r rec; do
        [ -n "$rec" ] || continue
        IFS=$'\x1f' read -r key contract folder wt writes source agent model session parent user acquired expires token <<EOF
$rec
EOF
        flag=''; [ -n "$expires" ] && [ "$now" -ge "$expires" ] && flag='  [STALE: lease ran out]'
        printf '%-14s %s  until %s%s\n' "$key" "$(hk_format_identity "$agent" "$model" "$session" "$parent" "$user")" "$(hk_utc_text "$expires")" "$flag"
        count=$((count + 1))
    done <<EOF
$HK_CLAIMS
EOF
    [ $count -gt 0 ] || echo 'No claims.'
}