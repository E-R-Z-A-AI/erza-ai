# The bash port's plumbing: JSON in and out, paths, identity, time. The port makes the same decisions as the
# PowerShell scripts for a machine without PowerShell; tests/run.ps1 runs one table of cases against both.
# bash 3.2 (macOS) and up: no associative arrays, no ${x,,}.

set -f
HK_CYGPATH=$(command -v cygpath 2>/dev/null)

# JSON fields as "key<TAB>value" lines, keys dotted (tool_input.file_path); an array is joined with newlines. Values
# escape \ as \\ and newline, CR and tab as \n \r \t, so hk_field can restore them with printf %b.
# jq, node, python3, perl: the first that runs. Exit 3 when the text is not JSON; 4 when nothing can read it.
hk_json_fields() {
    local keys=$*
    local text
    text=$(cat)
    if command -v jq >/dev/null 2>&1; then
        printf '%s' "$text" | jq -r --arg keys "$keys" '
            def enc: gsub("\\\\"; "\\\\") | gsub("\n"; "\\n") | gsub("\r"; "\\r") | gsub("\t"; "\\t");
            . as $r | ($keys | split(" "))[] as $k
            | (try ($r | getpath($k | split("."))) catch null) as $v
            | select($v != null)
            | "\($k)\t\(if ($v | type) == "array" then ($v | map(if type == "string" then . else tojson end) | join("\n")) elif ($v | type) == "string" then $v else ($v | tojson) end | enc)"' 2>/dev/null || return 3
        return 0
    fi
    if command -v node >/dev/null 2>&1; then
        printf '%s' "$text" | node -e '
            let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
                let r; try { r = JSON.parse(s) } catch (e) { process.exit(3) }
                const enc = v => v.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t");
                const str = v => typeof v === "string" ? v : JSON.stringify(v);
                for (const k of process.argv[1].split(" ").filter(Boolean)) {
                    let v = r; for (const p of k.split(".")) v = (v !== null && typeof v === "object" && !Array.isArray(v)) ? v[p] : undefined;
                    if (v === undefined || v === null) continue;
                    process.stdout.write(k + "\t" + enc(Array.isArray(v) ? v.map(str).join("\n") : str(v)) + "\n");
                } })' "$keys"
        return $?
    fi
    if command -v python3 >/dev/null 2>&1 && python3 -c '' >/dev/null 2>&1; then
        printf '%s' "$text" | python3 -c '
import json, sys
try: r = json.loads(sys.stdin.buffer.read().decode("utf-8"))
except Exception: sys.exit(3)
enc = lambda v: v.replace("\\", "\\\\").replace("\n", "\\n").replace("\r", "\\r").replace("\t", "\\t")
st = lambda v: v if isinstance(v, str) else json.dumps(v, ensure_ascii=False)
out = []
for k in sys.argv[1].split():
    v = r
    for p in k.split("."): v = v.get(p) if isinstance(v, dict) else None
    if v is None: continue
    out.append(k + "\t" + enc("\n".join(st(x) for x in v) if isinstance(v, list) else st(v)))
sys.stdout.buffer.write(("".join(x + "\n" for x in out)).encode("utf-8"))' "$keys"
        return $?
    fi
    if command -v perl >/dev/null 2>&1 && perl -MJSON::PP -e 1 >/dev/null 2>&1; then
        printf '%s' "$text" | perl -MJSON::PP -e '
            local $/; my $s = <STDIN>; my $r = eval { JSON::PP->new->utf8(1)->allow_nonref(1)->decode($s) }; exit 3 unless defined $r || $s =~ /^\s*null\s*$/;
            binmode STDOUT, ":utf8";
            my $str = sub { my $v = shift; ref $v ? JSON::PP->new->canonical(1)->encode($v) : (JSON::PP::is_bool($v) ? ($v ? "true" : "false") : "$v") };
            for my $k (split / /, $ARGV[0]) { next unless length $k; my $v = $r;
                for my $p (split /\./, $k) { $v = (ref $v eq "HASH") ? $v->{$p} : undef }
                next unless defined $v;
                my $t = ref $v eq "ARRAY" ? join("\n", map { $str->($_) } @$v) : $str->($v);
                $t =~ s/\\/\\\\/g; $t =~ s/\n/\\n/g; $t =~ s/\r/\\r/g; $t =~ s/\t/\\t/g; print "$k\t$t\n" }' "$keys"
        return $?
    fi
    hk_json_strict "$text" $keys
}

# Without any JSON tool: only "key": "plain string" pairs (no escapes but \\ and \/), only the asked keys, and the
# document must look like an object. Anything it cannot read for certain is a refusal, never a guess.
hk_json_strict() {
    local text=$1; shift
    case "$text" in *'{'*'}'*) ;; *) return 3 ;; esac
    local k leaf v
    for k in "$@"; do
        leaf=${k##*.}
        case "$text" in *"\"$leaf\""*) ;; *) continue ;; esac
        v=$(printf '%s' "$text" | sed -n "s/.*\"$leaf\"[[:space:]]*:[[:space:]]*\"\\([^\"]*\\)\".*/\\1/p" | head -n 1)
        if [ -z "$v" ]; then
            if printf '%s' "$text" | grep -Eq "\"$leaf\"[[:space:]]*:[[:space:]]*true"; then printf '%s\ttrue\n' "$k"; continue; fi
            if printf '%s' "$text" | grep -Eq "\"$leaf\"[[:space:]]*:[[:space:]]*false"; then printf '%s\tfalse\n' "$k"; continue; fi
            return 4
        fi
        case "$v" in *'\'*) v=${v//\\\\/\\}; v=${v//\\\//\/}; case "$v" in *'\'*) return 4 ;; esac ;; esac
        printf '%s\t%s\n' "$k" "$v"
    done
}

# One field from hk_json_fields output, decoded.
hk_field() {
    local fields=$1 key=$2 line
    while IFS= read -r line; do
        if [ "${line%%	*}" = "$key" ]; then printf '%b' "${line#*	}"; return 0; fi
    done <<EOF
$fields
EOF
    return 1
}

hk_json_string() {
    local s=$1
    s=${s//\\/\\\\}; s=${s//\"/\\\"}; s=${s//$'\n'/\\n}; s=${s//$'\r'/\\r}; s=${s//$'\t'/\\t}
    printf '"%s"' "$s"
}

# hk_json_string into the variable named $1, without the fork a command substitution costs.
hk_json_var() {
    local hk_v=$2
    hk_v=${hk_v//\\/\\\\}; hk_v=${hk_v//\"/\\\"}; hk_v=${hk_v//$'\n'/\\n}; hk_v=${hk_v//$'\r'/\\r}; hk_v=${hk_v//$'\t'/\\t}
    printf -v "$1" '"%s"' "$hk_v"
}

# Absolute, forward slashes, . and .. resolved, drive letter form on Windows (C:/x, as PowerShell writes it).
hk_full_path() {
    local p=${1//\\//} base=${2:-$PWD}
    case "$p" in
        # Git Bash names Windows paths /c/x, and mounts /tmp on the user's temp folder.
        /*) if [ -n "$HK_CYGPATH" ]; then p=$(cygpath -m "$p"); fi ;;
    esac
    case "$p" in
        /*|[a-zA-Z]:/*|[a-zA-Z]:) ;;
        *) p="$(hk_full_path "$base")/$p" ;;
    esac
    local prefix='' rest=$p
    case "$p" in [a-zA-Z]:*) prefix=${p:0:2}; rest=${p:2} ;; esac
    local out=() part IFS=/
    for part in $rest; do
        case "$part" in
            ''|.) ;;
            ..) [ ${#out[@]} -gt 0 ] && out=("${out[@]:0:${#out[@]}-1}") ;;
            *) out+=("$part") ;;
        esac
    done
    if [ ${#out[@]} -eq 0 ]; then printf '%s/' "$prefix"; else printf '%s/%s' "$prefix" "${out[*]}"; fi
}

hk_rooted() { case "${1//\\//}" in /*|[a-zA-Z]:/*) return 0 ;; esac; return 1; }

# The path with every symbolic link (and, under Git Bash, junction) on the way resolved; a missing tail is kept.
hk_real_path() {
    local p depth=${2:-0} head tail='' target dir
    p=$(hk_full_path "$1")
    head=$p
    while [ -n "$head" ] && [ ! -e "$head" ] && [ ! -L "$head" ]; do
        case "$head" in */*) ;; *) break ;; esac
        tail="/${head##*/}$tail"; head=${head%/*}
        case "$head" in ''|[a-zA-Z]:) head="$head/"; break ;; esac
    done
    if [ -L "$head" ] && [ ! -d "$head" ] && [ "$depth" -lt 32 ]; then
        target=$(readlink "$head")
        hk_rooted "$target" || target="${head%/*}/$target"
        head=$(hk_real_path "$target" $((depth + 1)))
    elif [ -d "$head" ]; then
        head=$(cd -P "$head" 2>/dev/null && pwd -P) || head=$p
    elif [ -e "$head" ]; then
        dir=$(cd -P "${head%/*}/" 2>/dev/null && pwd -P) && head="$dir/${head##*/}"
    fi
    hk_full_path "$head$tail"
}

# Case-insensitive, as the PowerShell side compares paths everywhere.
hk_same() { local r; shopt -q nocasematch && r=1; shopt -s nocasematch; [[ "$1" == "$2" ]]; local s=$?; [ -n "$r" ] || shopt -u nocasematch; return $s; }
hk_contains() { local r; shopt -q nocasematch && r=1; shopt -s nocasematch; [[ "$1" == *"$2"* ]]; local s=$?; [ -n "$r" ] || shopt -u nocasematch; return $s; }
hk_under() { local r; shopt -q nocasematch && r=1; shopt -s nocasematch; [[ "$1" == "$2"/* ]]; local s=$?; [ -n "$r" ] || shopt -u nocasematch; return $s; }

hk_sha256() {
    if command -v sha256sum >/dev/null 2>&1; then printf '%s' "$1" | sha256sum | cut -c1-64
    else printf '%s' "$1" | shasum -a 256 | cut -c1-64; fi
}

hk_lower() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }

hk_now() { date -u +%s; }

hk_utc_text() {
    [ -n "$1" ] || return 0
    date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -r "$1" +%Y-%m-%dT%H:%M:%SZ
}

# Get-AgentIdentity: the launcher's HARNESS_* variables, else the runtime's marker and the OS user.
hk_identity_fields() {
    local agent=${HARNESS_AGENT:-}
    [ -n "$agent" ] || { if [ -n "${CLAUDECODE:-}" ]; then agent=claude-code; else agent=unknown; fi; }
    HK_AGENT=$agent
    HK_MODEL=${HARNESS_MODEL:-}
    HK_SESSION=${HARNESS_SESSION:-$1}
    HK_PARENT=${HARNESS_PARENT:-}
    HK_USER="${USERNAME:-${USER:-$(id -un 2>/dev/null)}}@${COMPUTERNAME:-$(hostname 2>/dev/null | cut -d. -f1)}"
}

hk_format_identity() {
    local agent=$1 model=$2 session=$3 parent=$4 user=$5 out
    [ -n "$agent$user" ] || { printf 'an unrecorded agent'; return; }
    out=$agent
    [ -n "$model" ] && out="$out, model $model"
    [ -n "$session" ] && out="$out, session $session"
    [ -n "$parent" ] && out="$out, parent $parent"
    printf '%s (%s)' "$out" "$user"
}

# Names of the git repositories directly inside $1, comma separated (set -f is on, so the glob is enabled here).
hk_nested_repos() {
    local d out=''
    set +f
    for d in "$1"/*/ "$1"/.[!.]*/; do
        [ -e "${d}.git" ] && [ "$(basename "$d")" != .git ] && out="$out${out:+, }$(basename "$d")"
    done
    set -f
    printf '%s' "$out"
}

# Prints the refusal when $1 is no git work tree but holds repositories (Get-ParentFolderRefusal).
hk_parent_folder_refusal() {
    git -C "$1" rev-parse --is-inside-work-tree >/dev/null 2>&1 && return 1
    local nested
    nested=$(hk_nested_repos "$1")
    [ -n "$nested" ] || return 1
    printf 'this folder is not a git repository but holds %s (%s), and git state is how the kit sees changes. Install the kit inside the repository you work on and start the session there.' "$(printf '%s' "$nested" | tr ',' '\n' | grep -c .)" "$nested"
}

# CommitGuard.ps1's Get-SharedHooksNote: a linked worktree runs the clone's shared hooks unless core.hooksPath points into its own git dir.
hk_linked_worktree() {
    local gd cd
    gd=$(git -C "$1" rev-parse --absolute-git-dir 2>/dev/null) && cd=$(git -C "$1" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || return 1
    [ "$(hk_full_path "$gd")" != "$(hk_full_path "$cd")" ]
}

hk_shared_hooks_note() {
    local hooks gd
    hk_linked_worktree "$1" || return 0
    hooks=$(git -C "$1" rev-parse --git-path hooks 2>/dev/null) || return 0
    hk_rooted "$hooks" || hooks="$1/$hooks"
    hooks=$(hk_full_path "$hooks"); gd=$(hk_full_path "$(git -C "$1" rev-parse --absolute-git-dir)")
    case "$hooks" in "$gd"/*) return 0 ;; esac
    echo "this is a linked worktree, and the commit hooks sit in the clone's shared hooks folder ($hooks), so every worktree of the clone runs them: in a tree without the kit they exit at once and check nothing, in one with the kit they check that tree's own commit. To give this worktree its own hooks, run workflow.ps1 commit-hook install -LocalHooks"
}
