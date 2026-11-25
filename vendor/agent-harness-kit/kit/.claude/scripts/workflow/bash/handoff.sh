# Bash port of the handoff index (context/HandoffEntries.ps1 Show-Handoff without paths): one line per open stream.

# Days since 1970-01-01 for yyyy-mm-dd, in shell arithmetic so no date(1) dialect matters.
hk_days() {
    local y=$((10#$1)) m=$((10#$2)) d=$((10#$3)) era yoe doy doe
    [ $m -le 2 ] && y=$((y - 1))
    era=$(( (y >= 0 ? y : y - 399) / 400 )); yoe=$((y - era * 400))
    doy=$(( (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1 )); doe=$((yoe * 365 + yoe / 4 - yoe / 100 + doy))
    echo $((era * 146097 + doe - 719468))
}

hk_handoff_show() {
    local root=$1 dir="$1/.agents/handoff" file line status next updated key value stale_days today count=0 inside first
    stale_days=$(hk_json_fields handoffStaleDays < "$root/.agents/harness/context.json" 2>/dev/null | cut -f2)
    today=$(hk_days $(date -u +%Y) $(date -u +%m) $(date -u +%d))
    if [ -d "$dir" ]; then
        while IFS= read -r file; do
            [ -n "$file" ] || continue
            status=''; next=''; updated=''; inside=0; first=1
            while IFS= read -r line || [ -n "$line" ]; do
                line=${line%$'\r'}
                if [ $first -eq 1 ]; then first=0; line=${line#$'\xef\xbb\xbf'}; [ "$line" = '---' ] && { inside=1; continue; }; break; fi
                case "$line" in ---*) break ;; esac
                if [[ $line =~ ^([a-z_]+):[[:space:]]*(.*)$ ]]; then
                    key=${BASH_REMATCH[1]}; value=$(printf '%s' "${BASH_REMATCH[2]}" | sed -E 's/[[:space:]]+$//')
                    case "$key" in status) status=$value ;; next) next=$value ;; updated) updated=$value ;; esac
                fi
            done < "$dir/$file"
            local stale=''
            if [ -n "$stale_days" ] && [[ $updated =~ ^([0-9]{4})-([0-9]{2})-([0-9]{2}) ]]; then
                [ $((today - $(hk_days "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}" "${BASH_REMATCH[3]}"))) -gt "$stale_days" ] && stale='  [STALE]'
            fi
            printf '%-14s %-34s %s%s\n' "$status" "${file%.md}" "$next" "$stale"
            count=$((count + 1))
        done < <(ls "$dir" 2>/dev/null | grep '\.md$' | grep -v '^README\.md$' | LC_ALL=C sort)
    fi
    [ $count -gt 0 ] || echo 'No open handoff entries.'
}
