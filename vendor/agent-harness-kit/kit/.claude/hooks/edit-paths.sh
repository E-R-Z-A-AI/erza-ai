# Bash port of edit-paths.ps1: the files one tool call edits, absolute with forward slashes, one per line.
# $1 is hk_json_fields output for tool_name, tool_input.{file_path,notebook_path,path,command} and cwd; $2 the repo root.
hk_edited_paths() {
    local fields=$1 root=$2 named=() v f patch tool cwd base line re out=''
    for f in file_path notebook_path path; do
        v=$(hk_field "$fields" "tool_input.$f") && [ -n "$v" ] && named+=("$v")
    done
    patch=$(hk_field "$fields" tool_input.command)
    tool=$(hk_field "$fields" tool_name)
    if [ -n "$patch" ] && { hk_same "$tool" apply_patch || hk_contains "$patch" '*** Begin Patch'; }; then
        re='^\*\*\* (Add File|Update File|Delete File|Move to): (.+)$'
        while IFS= read -r line; do
            if [[ $line =~ $re ]]; then
                v=${BASH_REMATCH[2]}
                v="${v%"${v##*[![:space:]]}"}"
                [ -n "$v" ] && named+=("$v")
            fi
        done <<EOF
$patch
EOF
    fi
    cwd=$(hk_field "$fields" cwd)
    if [ -n "$cwd" ] && hk_rooted "$cwd"; then base=$cwd; else base=$root; fi
    for v in "${named[@]}"; do
        v=$(hk_full_path "$v" "$base")
        case $'\n'"$out" in *$'\n'"$v"$'\n'*) ;; *) out="$out$v"$'\n' ;; esac
    done
    printf '%s' "$out"
}
