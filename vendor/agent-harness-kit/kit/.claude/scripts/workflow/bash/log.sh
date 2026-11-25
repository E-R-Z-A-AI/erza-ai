# Bash port of metrics/MetricsLog.ps1 Add-MetricEvent: one JSON line per event in .agents/metrics/events.jsonl.
# hk_log <root> <hook> <decision> <session> <paths, one per line> [extra JSON members, e.g. '"chars":120']

# UTC with milliseconds into the variable named $1, as the PowerShell side writes it: the gate orders checks by time,
# often under a second apart. EPOCHREALTIME is bash 5; older shells get .000.
hk_log_now() {
    local t=${EPOCHREALTIME//,/.} ms=000 stamp
    if [ -n "$t" ]; then ms=${t#*.}000; ms=${ms:0:3}; t=${t%.*}; else t=-1; fi
    if [ "${BASH_VERSINFO[0]}${BASH_VERSINFO[1]}" -ge 42 ] 2>/dev/null; then TZ=UTC0 printf -v stamp '%(%Y-%m-%dT%H:%M:%S)T' "$t"
    else stamp=$(date -u +%Y-%m-%dT%H:%M:%S); fi
    printf -v "$1" '%s.%sZ' "$stamp" "$ms"
}

# Get-MetricTool: the launcher's HARNESS_AGENT, else the runtime's marker.
hk_tool() {
    if [ -n "${HARNESS_AGENT:-}" ]; then printf '%s' "$HARNESS_AGENT"
    elif [ -n "${CLAUDECODE:-}" ]; then printf 'claude-code'
    elif [ -n "${CODEX_SANDBOX:-}${CODEX_HOME:-}" ]; then printf 'codex'
    else printf 'unknown'; fi
}

# Each process start costs tens of milliseconds under Git Bash, so this spends builtins where it can.
hk_log() {
    local root=$1 hook=$2 decision=$3 session=${HARNESS_SESSION:-$4} paths=$5 extra=$6 dir file limit=4194304 p list='' size now line
    dir="$root/.agents/metrics"
    [ -d "$dir" ] || mkdir -p "$dir" 2>/dev/null || return 0
    file="$dir/events.jsonl"
    local q h d s t m r
    while IFS= read -r p; do
        [ -n "$p" ] || continue
        hk_under "$p" "$root" && p=${p:$((${#root} + 1))}
        hk_json_var q "$p"; list="${list:+$list,}$q"
    done <<EOF
$paths
EOF
    if [ -f "$file" ]; then
        while IFS= read -r line; do
            [[ $line =~ \"metricsMaxBytes\"[[:space:]]*:[[:space:]]*([0-9]+) ]] && { [ "${BASH_REMATCH[1]}" -gt 0 ] && limit=${BASH_REMATCH[1]}; break; }
        done < "$root/.agents/harness/context.json"
        size=$(wc -c < "$file" 2>/dev/null)
        [ "$((size + 0))" -gt "$limit" ] && mv -f "$file" "$dir/events.1.jsonl" 2>/dev/null
    fi
    hk_log_now now
    hk_json_var h "$hook"; hk_json_var d "$decision"; hk_json_var t "$(hk_tool)"; hk_json_var r "$root"
    if [ -n "$session" ]; then hk_json_var s "$session"; else s=null; fi
    if [ -n "${HARNESS_MODEL:-}" ]; then hk_json_var m "$HARNESS_MODEL"; else m=null; fi
    # Latency since .claude/hooks/run started, interpreter start included; EPOCHREALTIME is bash 5.
    local ms='' us=${EPOCHREALTIME//[.,]/}
    case "${HARNESS_HOOK_T0:-}" in ''|*[!0-9]*) ;; *) [ -n "$us" ] && ms=",\"ms\":$(( us / 1000 - HARNESS_HOOK_T0 ))" ;; esac
    printf '{"time":"%s","hook":%s,"decision":%s,"paths":[%s],"session":%s,"tool":%s,"model":%s,"root":%s%s%s}\n' \
        "$now" "$h" "$d" "$list" "$s" "$t" "$m" "$r" "$ms" "${extra:+,$extra}" >> "$file" 2>/dev/null
    return 0
}
