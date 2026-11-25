# The bash port of workflow.ps1, for a machine with no PowerShell: the commands an agent or a commit needs on every
# change (claims, the handoff index, the commit check), with the same files and rules as the PowerShell commands.
# The rest (doctor, route, impact, verify, budget, tasks check/accept, handoff validate/close, build-index,
# check-index, skills, report) need PowerShell and say so with exit 3; they are analysis, not enforcement.
#   bash .claude/scripts/workflow/workflow.sh <command> [args]   (sh .claude/scripts/workflow/workflow picks this itself)

if [ "${1:-}" = help ]; then cat "$(dirname "${BASH_SOURCE[0]}")/help.txt"; exit 0; fi

HK_ROOT=$(git rev-parse --show-toplevel 2>/dev/null) || { echo 'workflow: not inside a git work tree' >&2; exit 1; }
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
. "$here/bash/core.sh"; . "$here/bash/tasks.sh"; . "$here/bash/scaffold.sh"; . "$here/bash/handoff.sh"; . "$here/bash/protected.sh"
root=$(hk_full_path "$HK_ROOT")

fail() { echo "workflow: $*" >&2; exit 1; }
needs_powershell() {
    echo "workflow $*: needs PowerShell (PowerShell 7, or Windows PowerShell 5.1 on Windows), and this machine has neither. Install PowerShell 7: https://aka.ms/powershell - the bash port runs tasks claim/release/claims, handoff show, commit-check and commit-hook install." >&2
    exit 3
}

json_or_null() { if [ -n "$1" ]; then hk_json_string "$1"; else printf 'null'; fi; }
owner_json() { printf '{"agent":%s,"model":%s,"session":%s,"parent":%s,"user":%s}' "$(json_or_null "$1")" "$(json_or_null "$2")" "$(json_or_null "$3")" "$(json_or_null "$4")" "$(json_or_null "$5")"; }

# Get-TaskContract: one contract by id or scope/id, into HK_C_*.
find_task() {
    local id=$1 file hits=0 names='' chosen=''
    while IFS= read -r file; do
        [ -n "$file" ] || continue
        hk_read_contract "$file" "$root"
        if [ "$HK_C_ID" = "$id" ] || [ "$HK_C_SCOPE/$HK_C_ID" = "$id" ]; then hits=$((hits + 1)); names="${names:+$names, }$HK_C_SCOPE/$HK_C_ID"; chosen=$file; fi
    done < <(hk_contract_files "$root")
    [ $hits -gt 0 ] || fail "no open task '$id'"
    [ $hits -eq 1 ] || fail "'$id' names $hits tasks; use scope/id: $names"
    hk_read_contract "$chosen" "$root"
    [ -z "$HK_C_INVALID" ] || fail "$HK_C_PATH cannot be parsed - $HK_C_INVALID; fix it first"
}

claim_path() { printf '%s/claims/%s.json' "$(hk_shared_state_dir "$root")" "$(printf '%s' "$1" | sed 's/[^A-Za-z0-9_-]/__/g')"; }

lease_seconds() {
    local minutes
    minutes=$(hk_json_fields claimLeaseMinutes < "$root/.agents/harness/context.json" 2>/dev/null | cut -f2)
    printf '%s' $(( ${minutes:-240} * 60 ))
}

same_agent() {
    # Test-SameAgent: sessions decide when either carries one; else agent and user.
    local a_agent=$1 a_session=$2 a_user=$3 b_agent=$4 b_session=$5 b_user=$6
    if [ -n "$a_session$b_session" ]; then [ -n "$a_session" ] && [ "$a_session" = "$b_session" ]; return; fi
    [ "$a_agent" = "$b_agent" ] && [ "$a_user" = "$b_user" ]
}

atomic_write() { local tmp="$1.$$.$RANDOM.tmp"; mkdir -p "$(dirname "$1")"; printf '%s\n' "$2" > "$tmp" && mv -f "$tmp" "$1"; }

tasks_claim() {
    local id=$1 force=$2 key worktree path record now expires token acquired outcome='claimed' fields held_agent held_session held_user held_expires
    find_task "$id"
    key="$HK_C_SCOPE/$HK_C_ID"
    case " ready claimed active blocked " in *" $HK_C_STATE "*) ;; *) fail "$key is '$HK_C_STATE'; only a ready, claimed, active, blocked task can be claimed (a draft becomes ready once tasks check passes)" ;; esac
    worktree=${HK_C_WORKTREE:-$root}
    hk_identity_fields ''
    now=$(hk_now); expires=$((now + $(lease_seconds))); acquired=$now
    token=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')
    path=$(claim_path "$key"); mkdir -p "$(dirname "$path")"
    local writes_json='' item
    while IFS= read -r item; do [ -n "$item" ] && writes_json="${writes_json:+$writes_json,}$(hk_json_string "$item")"; done <<EOF
$HK_C_WRITES
EOF
    local data
    data=$(printf '{"task":%s,"contract":%s,"folder":%s,"worktree":%s,"writes":[%s],"source":%s}' "$(hk_json_string "$key")" "$(hk_json_string "$HK_C_PATH")" "$(hk_json_string "$HK_C_FOLDER")" "$(hk_json_string "$worktree")" "$writes_json" "$(hk_json_string "$root")")
    while :; do
        record=$(printf '{"token":"%s","owner":%s,"acquired":%s,"expires":%s,"data":%s}' "$token" "$(owner_json "$HK_AGENT" "$HK_MODEL" "$HK_SESSION" "$HK_PARENT" "$HK_USER")" "$acquired" "$expires" "$data")
        if (set -C; printf '%s\n' "$record" > "$path") 2>/dev/null; then break; fi
        fields=$(hk_json_fields token acquired expires owner.agent owner.model owner.session owner.parent owner.user < "$path" 2>/dev/null)
        if ! hk_field "$fields" token >/dev/null; then
            [ $(( now - $(date -r "$path" +%s 2>/dev/null || echo "$now") )) -gt 60 ] || { sleep 0.2; now=$(hk_now); continue; }
            rm -f "$path"; continue
        fi
        held_agent=$(hk_field "$fields" owner.agent); held_session=$(hk_field "$fields" owner.session); held_user=$(hk_field "$fields" owner.user); held_expires=$(hk_field "$fields" expires)
        if same_agent "$held_agent" "$held_session" "$held_user" "$HK_AGENT" "$HK_SESSION" "$HK_USER"; then
            acquired=$(hk_field "$fields" acquired)
            record=$(printf '{"token":"%s","owner":%s,"acquired":%s,"expires":%s,"data":%s}' "$token" "$(owner_json "$HK_AGENT" "$HK_MODEL" "$HK_SESSION" "$HK_PARENT" "$HK_USER")" "$acquired" "$expires" "$data")
            atomic_write "$path" "$record"; outcome='renewed'; break
        fi
        local who; who=$(hk_format_identity "$held_agent" "$(hk_field "$fields" owner.model)" "$held_session" "$(hk_field "$fields" owner.parent)" "$held_user")
        if [ "$now" -lt "$held_expires" ] && [ -z "$force" ]; then
            fail "$key is claimed by $who since $(hk_utc_text "$(hk_field "$fields" acquired)"), lease until $(hk_utc_text "$held_expires"). Leave it, ask its owner, or take it with -Force"
        fi
        outcome="taken over from $who"; [ "$now" -ge "$held_expires" ] && outcome="$outcome (lease had run out)"
        local aside="$path.$token.broken"
        mv "$path" "$aside" 2>/dev/null && rm -f "$aside"
    done
    local contract="$root/$HK_C_PATH" text updated
    text=$(cat "$contract"); updated=$text
    [ "$HK_C_STATE" = ready ] && updated=$(printf '%s\n' "$updated" | awk 'done != 1 && /^state:/ { print "state: claimed"; done = 1; next } { print }')
    if [ -z "$HK_C_WORKTREE" ]; then
        if printf '%s\n' "$updated" | grep -q '^worktree:'; then updated=$(printf '%s\n' "$updated" | awk -v w="$worktree" 'done != 1 && /^worktree:/ { print "worktree: " w; done = 1; next } { print }')
        else updated=$(printf '%s\n' "$updated" | awk -v w="$worktree" '{ print } done != 1 && /^state:/ { print "worktree: " w; done = 1 }'); fi
    fi
    [ "$updated" = "$text" ] || atomic_write "$contract" "$updated"
    printf '{"task":%s,"outcome":%s,"holder":%s,"worktree":%s,"expires":%s}\n' "$(hk_json_string "$key")" "$(hk_json_string "$outcome")" "$(owner_json "$HK_AGENT" "$HK_MODEL" "$HK_SESSION" "$HK_PARENT" "$HK_USER")" "$(hk_json_string "$worktree")" "$(hk_json_string "$(hk_utc_text "$expires")")"
}

tasks_release() {
    local id=$1 force=$2 rec key contract folder wt writes source agent model session parent user acquired expires token hits=0 names='' chosen=''
    hk_read_claims "$root"
    while IFS= read -r rec; do
        [ -n "$rec" ] || continue
        IFS=$'\x1f' read -r key _ <<EOF
$rec
EOF
        if [ "$key" = "$id" ] || [ "${key#*/}" = "$id" ]; then hits=$((hits + 1)); names="${names:+$names, }$key"; chosen=$rec; fi
    done <<EOF
$HK_CLAIMS
EOF
    [ $hits -gt 0 ] || fail "no claim on '$id'"
    [ $hits -eq 1 ] || fail "'$id' names $hits claims; use scope/id: $names"
    IFS=$'\x1f' read -r key contract folder wt writes source agent model session parent user acquired expires token <<EOF
$chosen
EOF
    hk_identity_fields ''
    if [ "$(hk_now)" -lt "$expires" ] && [ -z "$force" ] && ! same_agent "$agent" "$session" "$user" "$HK_AGENT" "$HK_SESSION" "$HK_USER"; then
        fail "$key is held by $(hk_format_identity "$agent" "$model" "$session" "$parent" "$user") until $(hk_utc_text "$expires"); only its holder releases a live claim, or -Force"
    fi
    local path; path=$(claim_path "$key")
    [ "$(hk_json_fields token < "$path" 2>/dev/null | cut -f2)" = "$token" ] && rm -f "$path"
    printf '{"task":%s,"released":true,"holder":%s}\n' "$(hk_json_string "$key")" "$(owner_json "$agent" "$model" "$session" "$parent" "$user")"
}

tasks_claims_json() {
    local rec key contract folder wt writes source agent model session parent user acquired expires token out='' now
    now=$(hk_now); hk_read_claims "$root"
    while IFS= read -r rec; do
        [ -n "$rec" ] || continue
        IFS=$'\x1f' read -r key contract folder wt writes source agent model session parent user acquired expires token <<EOF
$rec
EOF
        local stale=false; [ "$now" -ge "$expires" ] && stale=true
        out="${out:+$out,}$(printf '{"task":%s,"agent":%s,"model":%s,"session":%s,"parent":%s,"user":%s,"worktree":%s,"claimed":%s,"expires":%s,"stale":%s}' "$(json_or_null "$key")" "$(json_or_null "$agent")" "$(json_or_null "$model")" "$(json_or_null "$session")" "$(json_or_null "$parent")" "$(json_or_null "$user")" "$(json_or_null "$wt")" "$(json_or_null "$(hk_utc_text "$acquired")")" "$(json_or_null "$(hk_utc_text "$expires")")" "$stale")"
    done <<EOF
$HK_CLAIMS
EOF
    printf '[%s]\n' "$out"
}

commit_hook_install() {
    local hooks dir path call pre note
    if [ -n "$1" ]; then
        hk_linked_worktree "$root" || fail '-LocalHooks is for a linked worktree (git worktree add); this work tree owns the hooks folder of the clone, so there is nothing to separate'
        git -C "$root" config extensions.worktreeConfig true
        git -C "$root" config --worktree core.hooksPath "$(hk_full_path "$(git -C "$root" rev-parse --absolute-git-dir)")/hooks" || fail 'git could not set core.hooksPath for this worktree'
    fi
    hooks=$(git -C "$root" rev-parse --git-path hooks 2>/dev/null) || fail 'not a git work tree: there is no commit to guard'
    hk_rooted "$hooks" || hooks="$root/$hooks"
    dir=$(hk_full_path "$hooks"); path="$dir/commit-msg"
    call='sh "$(git rev-parse --show-toplevel)/.claude/scripts/workflow/workflow" commit-check -MessageFile "$1"'
    if [ -f "$path" ] && ! grep -q 'agent-harness-kit commit-check' "$path"; then fail "$path already exists and is not this kit's; add this line to it instead: $call"; fi
    mkdir -p "$dir"
    cat > "$path" <<'EOF'
#!/bin/sh
# agent-harness-kit commit-check: protected paths, credentials, decisions/ and task write scopes, for every committer.
root=$(git rev-parse --show-toplevel) || exit 1
# The hooks folder is shared by every worktree of the clone; one on an older kit has no commit-check -MessageFile.
[ -f "$root/.claude/scripts/workflow/checks/CheckRunner.ps1" ] || exit 0
exec sh "$root/.claude/scripts/workflow/workflow" commit-check -MessageFile "$1"
EOF
    chmod +x "$path" 2>/dev/null
    pre="$dir/pre-commit"
    if [ -f "$pre" ] && ! grep -q 'agent-harness-kit index-refresh' "$pre"; then
        if grep -q 'agent-harness-kit commit-check' "$pre"; then rm -f "$pre"; else echo "$pre is not this kit's, so a stale generated index is only warned about at commit; add this line to it to rebuild it there: sh \"\$(git rev-parse --show-toplevel)/.claude/scripts/workflow/workflow\" refresh-index || true" >&2; pre=''; fi
    fi
    if [ -n "$pre" ]; then
        cat > "$pre" <<'EOF'
#!/bin/sh
# agent-harness-kit index-refresh: a stale generated index is rebuilt and staged so this commit carries it. Never refuses.
root=$(git rev-parse --show-toplevel) || exit 0
[ -f "$root/.claude/scripts/workflow/checks/CheckRunner.ps1" ] || exit 0
sh "$root/.claude/scripts/workflow/workflow" refresh-index || true
exit 0
EOF
        chmod +x "$pre" 2>/dev/null
    fi
    echo "Installed $path: every commit in this clone, from any agent or person, runs commit-check with its message."
    if [ -n "$1" ]; then note="core.hooksPath is local to this worktree: hooks in the clone's shared folder, other tools' included, do not run here"; else note=$(hk_shared_hooks_note "$root"); fi
    [ -z "$note" ] || echo "Note: $note."
}

# CommitGuard.ps1's formats, run by perl because they use \b; without perl the scope check still runs.
HK_SECRETS_PERL='
my @f = (["a private key", qr/-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/], ["an AWS access key id", qr/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["a GitHub token", qr/\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})/], ["a Slack token", qr/\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ["an Anthropic API key", qr/\bsk-ant-[A-Za-z0-9_-]{20,}/], ["an OpenAI API key", qr/\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{40,}/],
  ["a Google API key", qr/\bAIza[0-9A-Za-z_-]{35}\b/], ["a Stripe live key", qr/\b[rs]k_live_[0-9A-Za-z]{24,}/]);
my ($file, $line) = ("", 0);
while (<STDIN>) { chomp;
  if (/^\+\+\+ (?:b\/)?(.*)$/) { $file = $1; next } if (/^@@ -\S+ \+(\d+)/) { $line = $1; next }
  next if !/^\+/ || /^\+\+\+/;
  if (index($_, "harness-allow-secret") < 0) { for my $x (@f) { print "$file:$line adds what looks like $x->[0]\n" if $_ =~ $x->[1] } }
  $line++ }'

# BlockedLiterals.ps1: case-insensitive fixed strings from the private file, matched against added lines; only file:line is printed.
HK_LITERALS_AWK='
BEGIN { while ((getline l < lits) > 0) { gsub(/^[[:space:]]+|[[:space:]]+$/, "", l); if (l != "") L[++n] = tolower(l) } }
/^\+\+\+ / { f = $0; sub(/^\+\+\+ (b\/)?/, "", f); next }
/^@@ / { s = $0; sub(/^@@ -[^ ]+ \+/, "", s); sub(/[^0-9].*/, "", s); line = s + 0; next }
/^\+/ { t = tolower(substr($0, 2)); for (i = 1; i <= n; i++) if (index(t, L[i])) { print f ":" line; break } line++ }'

commit_check() {
    local errors=() staged=() p i outside hit
    while IFS= read -r -d '' p; do [ -n "$p" ] && staged+=("$p"); done < <(git -C "$root" -c core.quotepath=off diff --cached --name-only --no-renames -z)
    hk_write_scopes "$root"
    for i in "${!HK_S_WORKTREE[@]}"; do
        hk_same "${HK_S_WORKTREE[$i]}" "$root" || continue
        outside=''
        for p in "${staged[@]}"; do
            hk_scope_allows "$i" "$p" && continue
            if hk_own_contract "$i" "$p"; then
                local before after
                if after=$(git -C "$root" -c core.quotepath=off show ":$p" 2>/dev/null); then
                    before=$(git -C "$root" -c core.quotepath=off show "HEAD:$p" 2>/dev/null) || continue
                    hk_contract_state_change "$before" "$after" && continue
                fi
                errors+=("staged change to $p, its own contract, beyond its state - a task cannot change the writes and accept commands it is held to. Unstage it; the orchestrator changes the contract from a checkout that is not the task's worktree")
                continue
            fi
            outside="${outside:+$outside, }$p"
        done
        [ -z "$outside" ] && continue
        local why="writes: $(hk_join ', ' "${HK_S_WRITES[$i]}")"
        [ -n "${HK_S_INVALID[$i]}" ] && why="its contract cannot be parsed (${HK_S_INVALID[$i]}); fix ${HK_S_CONTRACT[$i]} first"
        errors+=("staged outside the writes of $(hk_join ', ' "${HK_S_PATHS[$i]}"): $outside - $why. Unstage them, or ask for the scope under '## Scope request' in the task's REPORT.md")
    done
    if command -v perl >/dev/null 2>&1; then
        while IFS= read -r hit; do
            [ -n "$hit" ] && errors+=("$hit - remove it and rotate it if it is real; a known fake gets 'harness-allow-secret' on its line")
        done < <(git -C "$root" -c core.quotepath=off diff --cached --no-color --no-ext-diff -U0 | perl -e "$HK_SECRETS_PERL")
    else
        echo 'commit-check: perl is not on PATH, so staged credentials were not checked (task write scopes were).' >&2
    fi
    local lits
    lits=$(git -C "$root" config --get hooks.blockedLiteralsFile 2>/dev/null)
    case "$lits" in "~"|"~/"*) lits="$HOME${lits#\~}" ;; esac
    if [ -n "$lits" ] && [ ! -f "$lits" ]; then
        errors+=("hooks.blockedLiteralsFile names a file that does not exist: $lits - fix the setting (git config hooks.blockedLiteralsFile), or unset it")
    elif [ -n "$lits" ]; then
        while IFS= read -r hit; do
            [ -n "$hit" ] && errors+=("$hit adds a literal from your private blocked list (hooks.blockedLiteralsFile; not printed) - remove it, history is shared and permanent")
        done < <(git -C "$root" -c core.quotepath=off diff --cached --no-color --no-ext-diff -U0 | awk -v lits="$lits" "$HK_LITERALS_AWK")
    fi
    # Protected paths need an Approved-by: trailer from the person who allowed the change.
    local message='' approved='' reasons
    [ -n "$message_file" ] && [ -f "$message_file" ] && message=$(grep -v '^#' "$message_file")
    printf '%s\n' "$message" | grep -Eiq '^Approved-by:[[:space:]]*[^[:space:]]' && approved=1
    if [ -z "$approved" ] && [ ${#staged[@]} -gt 0 ] && command -v perl >/dev/null 2>&1; then
        while IFS=$'\t' read -r p reasons; do
            [ -n "$reasons" ] && errors+=("$p is $reasons (scopes.json protectedPaths) - a change to it needs an 'Approved-by: <name>' trailer in the commit message from the person who allowed it")
        done < <(perl -MJSON::PP -e "$HK_PROTECTED_PERL" "$root/.agents/harness/scopes.json" "${staged[@]}")
    fi
    local decisions=''
    for p in "${staged[@]}"; do
        case "$p" in .agents/decisions/README.md|.agents/decisions/_TEMPLATE.md) ;; .agents/decisions/*) decisions="${decisions:+$decisions, }$p" ;; esac
    done
    [ -n "$decisions" ] && [ -z "$approved" ] &&
        errors+=("$decisions - .agents/decisions/ is human-owned: the commit needs an 'Approved-by: <name>' trailer from its owner; an agent's lesson or rule goes to workflow propose instead")
    if [ -n "$message_file" ] && ! printf '%s\n' "$message" | grep -Eiq '^Check:[[:space:]]*[^[:space:]]' && [ ${#staged[@]} -gt 0 ] && command -v perl >/dev/null 2>&1; then
        local product
        product=$(perl -MJSON::PP -e "$HK_PRODUCT_PERL" "$root/.agents/harness/scopes.json" "${staged[@]}" | grep -c .)
        [ "$product" -gt 0 ] && echo "commit-check: product code changed ($product file(s)) and the message has no 'Check:' line - name what ran and its result, or 'Check: not run' and why" >&2
    fi
    [ ${#errors[@]} -eq 0 ] && return 0
    echo 'COMMIT REFUSED by the harness (workflow.ps1 commit-check):'
    for p in "${errors[@]}"; do echo "  $p"; done
    exit 1
}

# Claims and leases are the full profile (install --profile=full); core keeps task contracts without them.
full_profile() { grep -q 'profile=full' "$root/.claude/harness-kit.version" 2>/dev/null || fail "$1: claims and leases are part of the full profile; this repository runs core. Re-install with --profile=full (install.ps1 -Profile full) to use them."; }

command=$1; shift
json=''; force=''; message_file=''; range=''; local_hooks=''; args=()
while [ $# -gt 0 ]; do
    case "$1" in
        -Json|-json) json=1 ;;
        -Force|-force) force=1 ;;
        -MessageFile) message_file=$2; shift ;;
        -Range) range=$2; shift ;;
        -LocalHooks) local_hooks=1 ;;
        *) args+=("$1") ;;
    esac
    shift
done
case "$command" in
    tasks)
        case "${args[0]:-check}" in
            new) [ ${#args[@]} -eq 3 ] || fail 'tasks new needs an id and a title: tasks new S-001/T-001 "what changes"'; hk_task_new "$root" "${args[1]}" "${args[2]}" ;;
            claim) full_profile "tasks claim"; [ ${#args[@]} -eq 2 ] || fail 'tasks claim needs one task id'; tasks_claim "${args[1]}" "$force" ;;
            release) full_profile "tasks release"; [ ${#args[@]} -eq 2 ] || fail 'tasks release needs one task id'; tasks_release "${args[1]}" "$force" ;;
            claims) full_profile "tasks claims"; if [ -n "$json" ]; then tasks_claims_json; else hk_claim_lines "$root"; fi ;;
            *) needs_powershell "tasks ${args[0]:-check}" ;;
        esac ;;
    handoff)
        if [ "${args[0]:-show}" = show ] && [ ${#args[@]} -le 1 ]; then hk_handoff_show "$root"; else needs_powershell "handoff ${args[*]}"; fi ;;
    commit-check) if [ -n "$range" ]; then needs_powershell "commit-check -Range"; else commit_check; fi ;;
    commit-hook) [ "${args[0]:-install}" = install ] || fail 'commit-hook action must be install'; commit_hook_install "$local_hooks" ;;
    *) needs_powershell "$command" ;;
esac
