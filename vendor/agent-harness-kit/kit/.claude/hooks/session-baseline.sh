# Bash port of session-baseline.ps1: HEAD at SessionStart and the blob of every file already dirty then.
hk_session_state() {
    [ -n "$1" ] || return 1
    local dir="${TMPDIR:-/tmp}"
    dir="${dir%/}/agent-harness-sessions"
    mkdir -p "$dir" 2>/dev/null
    printf '%s/%s.start' "$dir" "$(printf '%s' "$1" | sed 's/[^A-Za-z0-9_-]/_/g')"
}

# Get-ChangedSince: tracked changes against $2 (everything tracked without a commit) and untracked files.
hk_changed_since() {
    { if [ -n "$2" ]; then git -C "$1" -c core.quotepath=off diff --name-only "$2" 2>/dev/null
      else git -C "$1" -c core.quotepath=off ls-files --cached 2>/dev/null; fi
      git -C "$1" -c core.quotepath=off ls-files --others --exclude-standard 2>/dev/null; } | tr -d '\r' | awk 'length && !seen[$0]++'
}

# Get-PathBlobs: "<blob> <path>" per path on stdin, sorted; "-" for a file that does not exist.
hk_path_blobs() {
    local root=$1 all present ids
    all=$(LC_ALL=C sort -u | awk 'length')
    [ -n "$all" ] || return 0
    present=$(printf '%s\n' "$all" | while IFS= read -r p; do [ -f "$root/$p" ] && printf '%s\n' "$p"; done)
    ids=''
    [ -n "$present" ] && ids=$(printf '%s\n' "$present" | git -C "$root" hash-object --stdin-paths 2>/dev/null | tr -d '\r')
    printf '%s\n' "$all" | HK_P=$present HK_I=$ids awk 'BEGIN { n = split(ENVIRON["HK_P"], P, "\n"); split(ENVIRON["HK_I"], I, "\n"); for (i = 1; i <= n; i++) B[P[i]] = I[i] }
        { print ((($0 in B) && B[$0] != "") ? B[$0] : "-") " " $0 }'
}

hk_baseline_set() {
    local state head
    state=$(hk_session_state "$1") || return 1
    git -C "$2" rev-parse --is-inside-work-tree >/dev/null 2>&1 || return 1
    head=$(git -C "$2" rev-parse --verify -q HEAD 2>/dev/null)
    { printf '%s\n' "$head"; hk_changed_since "$2" "$head" | hk_path_blobs "$2"; } > "$state"
}

hk_baseline_head() {
    local state
    state=$(hk_session_state "$1") || return 1
    [ -f "$state" ] || return 1
    head -n 1 "$state" | tr -d '\r'
}

# Get-SessionChanges: clean at SessionStart and changed now, or dirty then with other content now; 1 without a baseline.
hk_session_changes() {
    local state base
    state=$(hk_session_state "$1") || return 1
    [ -f "$state" ] || return 1
    base=$(hk_baseline_head "$1")
    hk_changed_since "$2" "$base" | hk_path_blobs "$2" | awk 'NR == FNR { if (FNR > 1) before[$0] = 1; next } !($0 in before) { print substr($0, index($0, " ") + 1) }' <(tr -d '\r' < "$state") -
}

# Test-SessionNoted: 0 when this session was already told $2; marks it told.
hk_session_noted() {
    local state
    state=$(hk_session_state "$1") || return 1
    [ -f "$state.$2" ] && return 0
    : > "$state.$2"
    return 1
}
