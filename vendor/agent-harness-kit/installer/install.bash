# install.ps1 for a machine with no PowerShell (macOS, Linux, WSL): the same copy, update, force and layout move, the
# same wiring merge (merge-wiring.pl, so perl is needed: it ships with macOS, Linux distributions and Git for Windows).
# -Replace/-Plan need PowerShell; this says so and changes nothing. Called by install.sh with install.ps1's flags.

kit_repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source_dir="$kit_repo/kit"
target='' update='' force='' commit_hook='' no_commit_hook='' local_hooks='' metrics_summaries='' profile=''
while [ $# -gt 0 ]; do
    case "$1" in
        -Target) target=$2; shift ;;
        -Update) update=1 ;;
        -Force) force=1 ;;
        -CommitHook) commit_hook=1 ;;
        -NoCommitHook) no_commit_hook=1 ;;
        -LocalHooks) local_hooks=1 ;;
        -CommitMetricsSummaries) metrics_summaries=1 ;;
        -Profile) profile=$2; shift ;;
        -Replace|-Plan|-ArchiveDir|-IgnoreArchive)
            echo "install: -Replace and -Plan need PowerShell (PowerShell 7, or Windows PowerShell 5.1 on Windows); install PowerShell 7 (https://aka.ms/powershell) and re-run. Nothing was changed." >&2; exit 3 ;;
    esac
    shift
done
fail() { echo "install: $* Nothing was changed." >&2; exit 1; }
[ -d "$target" ] || { echo "install: target does not exist: $target" >&2; exit 1; }
command -v perl >/dev/null 2>&1 || fail 'perl is not on PATH; without PowerShell the installer needs it to merge the hook wiring.'
root=$(cd "$target" && pwd)
. "$kit_repo/kit/.claude/scripts/workflow/bash/core.sh"
if refusal=$(hk_parent_folder_refusal "$root"); then fail "$refusal"; fi
if [ -f "$kit_repo/VERSION" ]; then version=$(head -n 1 "$kit_repo/VERSION" | tr -d '[:space:]')
else version=$(git -C "$kit_repo" describe --always --dirty 2>/dev/null); fi
version=${version:-unknown}

case "$profile" in core|full|'') ;; *) fail "-Profile must be core or full, not '$profile'." ;; esac
if [ -z "$profile" ]; then
    profile=$(grep -Eo 'profile=(core|full)' "$root/.claude/harness-kit.version" 2>/dev/null | head -n 1); profile=${profile#profile=}
    profile=${profile:-core}
fi
# Only full installs these skeletons; the engine scripts ship whole in both profiles.
full_only='^\.agents/(map|modules)/'

engine='^(\.claude|\.codex)/hooks/|^\.claude/scripts/|^\.claude/skills/harness-kit/|^\.claude/commands/harness-|^\.agents/HARNESS\.md$'
moves_from=('.claude/scripts/workflow/config/scopes.json' '.claude/scripts/workflow/config/context.json' '.claude/hooks/maintenance-map.ps1')
moves_to=('.agents/harness/scopes.json' '.agents/harness/context.json' '.agents/harness/maintenance-rows.ps1')
legacy=()
for i in 0 1 2; do
    old="$root/${moves_from[$i]}"
    [ -f "$old" ] || continue
    if [ $i -eq 2 ] && ! grep -Eq '\$script:MaintenanceRules[[:space:]]*=' "$old"; then continue; fi
    legacy+=("$i")
done
if [ ${#legacy[@]} -gt 0 ]; then
    names=''; for i in "${legacy[@]}"; do names="${names:+$names, }${moves_from[$i]}"; done
    [ -n "$update" ] || fail "an earlier kit layout is installed ($names); run with -Update so its rows and config move to .agents/harness/ with the engine."
    both=''; for i in "${legacy[@]}"; do [ -e "$root/${moves_to[$i]}" ] && both="${both:+$both; }${moves_from[$i]} and ${moves_to[$i]}"; done
    [ -z "$both" ] || fail "both layouts hold the repository's config: $both. Merge each old file into its new place, delete the old one, then re-run."
    for i in "${legacy[@]}"; do
        mkdir -p "$(dirname "$root/${moves_to[$i]}")"
        mv "$root/${moves_from[$i]}" "$root/${moves_to[$i]}"
        echo "move   ${moves_from[$i]} -> ${moves_to[$i]}"
    done
    rm -f "$root/.codex/hooks/maintenance-map.ps1"
    rmdir "$root/.claude/scripts/workflow/config" 2>/dev/null
fi

shared_skills=''; [ -d "$root/.agents/skills" ] && shared_skills=1
copied=0; skipped=0
while IFS= read -r file; do
    relative=${file#"$source_dir"/}
    case "$relative" in .claude/settings.json|.codex/hooks.json) continue ;; esac
    [ "$profile" = full ] || ! printf '%s' "$relative" | grep -Eq "$full_only" || continue
    to="$root/$relative"
    replace=''; { [ -n "$force" ] || { [ -n "$update" ] && printf '%s' "$relative" | grep -Eq "$engine"; }; } && replace=1
    if [ -e "$to" ] && [ -z "$replace" ]; then echo "skip   $relative (exists)"; skipped=$((skipped + 1)); continue; fi
    mkdir -p "$(dirname "$to")"
    cp -f "$file" "$to"
    echo "copy   $relative"
    copied=$((copied + 1))
done < <(find "$source_dir" -type f | LC_ALL=C sort)

# A shared-skills repository keeps the canonical harness-kit skill in .agents/skills and mirrors it; `skills sync` copies
# the canonical one over the mirrors, so it is refreshed with the engine copy and every mirror follows. Other skills stay.
if [ -n "$shared_skills" ] && { [ -n "$update$force" ] || [ ! -e "$root/.agents/skills/harness-kit" ]; }; then
    engine_skill="$root/.claude/skills/harness-kit"
    mirrors=$(perl -0ne 'if (/"skills"\s*:\s*\{[^}]*?"mirrors"\s*:\s*\[(.*?)\]/s) { print join("\n", $1 =~ /"([^"]+)"/g), "\n"; exit 0 } exit 3' "$root/.agents/harness/scopes.json" 2>/dev/null) || mirrors=$'.claude/skills\n.gemini/skills'
    for skill_root in .agents/skills $mirrors; do
        skill_root=${skill_root%/}
        [ "$root/$skill_root/harness-kit" = "$engine_skill" ] && continue
        rm -rf "$root/$skill_root/harness-kit"
        mkdir -p "$root/$skill_root"
        cp -R "$engine_skill" "$root/$skill_root/harness-kit"
        echo "copy   $skill_root/harness-kit (shared skill mirror)"
    done
fi

# Hooks an earlier kit wired: their entries are the kit's own and go when the wiring is merged.
names=(require-maintenance remind-maintenance guard-protected-paths guard-task-writes)
for f in "$source_dir"/.claude/hooks/*.ps1; do n=${f##*/}; names+=("${n%.ps1}"); done
# The hook folders are engine: on -Update or -Force a script the kit no longer ships is deleted, so nothing stale runs.
if [ -n "$update$force" ]; then
    if [ -d "$root/.claude/hooks" ]; then
        for f in "$root/.claude/hooks"/* "$root/.claude/hooks"/.[!.]*; do
            [ -f "$f" ] || continue
            [ -e "$source_dir/.claude/hooks/${f##*/}" ] || { rm -f "$f"; echo "remove .claude/hooks/${f##*/} (no longer in the kit)"; }
        done
    fi
    # Codex wires .claude/hooks/run; the copies an earlier kit kept in .codex/hooks/ are the kit's own.
    [ -d "$root/.codex/hooks" ] && { rm -rf "$root/.codex/hooks"; echo 'remove .codex/hooks/ (Codex runs .claude/hooks/run)'; }
fi
for relative in .claude/settings.json .codex/hooks.json; do
    mkdir -p "$(dirname "$root/$relative")"
    counts=$(perl "$kit_repo/installer/merge-wiring.pl" "$source_dir/$relative" "$root/$relative" "${names[@]}") || fail "could not merge $relative."
    set -- $counts
    denies=''; [ "$3" -gt 0 ] && denies=", $3 deny rules added"
    echo "hooks  $relative: $1 added, $2 superseded removed$denies"
done

printf '%s %s profile=%s\n' "$version" "$(date +%Y-%m-%d)" "$profile" >"$root/.claude/harness-kit.version"

touch "$root/.gitignore" "$root/.gitattributes"
ignore_lines=('artifacts/workflow-runs/' 'artifacts/harness-report.html')
# The event log is never committed; with --commit-metrics-summaries the weekly summaries are.
if [ -n "$metrics_summaries" ]; then
    if grep -qxF '.agents/metrics/' "$root/.gitignore"; then
        grep -vxF '.agents/metrics/' "$root/.gitignore" > "$root/.gitignore.tmp" && mv "$root/.gitignore.tmp" "$root/.gitignore"
        echo 'ignore .agents/metrics/ removed from .gitignore (summaries are committed)'
    fi
    ignore_lines+=('.agents/metrics/*' '!.agents/metrics/summaries/')
elif ! grep -qxF '.agents/metrics/*' "$root/.gitignore"; then
    ignore_lines+=('.agents/metrics/')
fi
for line in "${ignore_lines[@]}"; do
    grep -qxF "$line" "$root/.gitignore" || { printf '%s\n' "$line" >> "$root/.gitignore"; echo "ignore $line added to .gitignore"; }
done
for line in '*.sh text eol=lf' '.claude/hooks/run text eol=lf' '.claude/scripts/workflow/workflow text eol=lf'; do
    grep -qxF "$line" "$root/.gitattributes" || { printf '%s\n' "$line" >> "$root/.gitattributes"; echo "attr   $line added to .gitattributes"; }
done

[ -f "$root/.agents/harness/maintenance-rows.ps1" ] &&
    echo "note: .agents/harness/maintenance-rows.ps1 is from an earlier kit; install.ps1 -Update moves its product pattern and protected paths into scopes.json, this bash installer does not." >&2

# The commit check is core enforcement, so a git work tree gets the hook unless -NoCommitHook.
if [ -z "$no_commit_hook" ] && git -C "$root" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    (cd "$root" && sh .claude/scripts/workflow/workflow commit-hook install ${local_hooks:+-LocalHooks}) || echo 'warning: commit hook not installed (see above).' >&2
fi

echo ''
echo "$copied copied, $skipped skipped -> $root  (kit $version, profile $profile)"
n_specs=$(find "$root/.agents/specs" -maxdepth 1 -name '[0-9][0-9]-*.md' 2>/dev/null | wc -l | tr -d ' ')
[ "$n_specs" -eq 0 ] || echo "$n_specs numbered spec(s) already in .agents/specs: where doctor reports a missing index row, workflow specs sync-index (PowerShell) adds it, marked 'status: unknown - fill in'."
echo ''
echo 'Next, in that repo:'
echo '  git add -A ; sh .claude/scripts/workflow/workflow tasks claims'
echo '  (build-index and doctor need PowerShell: https://aka.ms/powershell)'
[ -n "$update" ] || echo '  then open it in Claude Code and run  /harness-init   (Codex: trust the hooks in /hooks first)'
