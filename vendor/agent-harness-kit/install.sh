#!/usr/bin/env bash
# The installer with the best interpreter here (kit/.claude/scripts/workflow/interpreter.sh): install.ps1 under
# PowerShell 7 or Windows PowerShell 5.1, else installer/install.bash, which needs perl and has no -Replace/-Plan.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
flags=()
target=""
for arg in "$@"; do
  case "$arg" in
    --force) flags+=(-Force) ;;
    --update) flags+=(-Update) ;;
    --replace) flags+=(-Replace) ;;
    --plan) flags+=(-Plan) ;;
    --ignore-archive) flags+=(-IgnoreArchive) ;;
    --commit-hook) flags+=(-CommitHook) ;;
    --no-commit-hook) flags+=(-NoCommitHook) ;;
    --local-hooks) flags+=(-LocalHooks) ;;
    --commit-metrics-summaries) flags+=(-CommitMetricsSummaries) ;;
    --profile=*) flags+=(-Profile "${arg#--profile=}") ;;
    --archive-dir=*) flags+=(-ArchiveDir "${arg#--archive-dir=}") ;;
    *) target="$arg" ;;
  esac
done
[ -n "$target" ] || { echo "usage: ./install.sh <target-repo> [--update | --replace [--plan] [--archive-dir=<dir>] [--ignore-archive]] [--profile=core|full] [--no-commit-hook] [--local-hooks] [--commit-metrics-summaries] [--force]" >&2; exit 1; }
. "$here/kit/.claude/scripts/workflow/interpreter.sh"
interpreter=$(harness_interpreter)
case "$interpreter" in
  pwsh|powershell) harness_run_ps1 "$interpreter" "$here/install.ps1" -Target "$target" ${flags[@]+"${flags[@]}"} ;;
  bash) exec bash "$here/installer/install.bash" -Target "$target" ${flags[@]+"${flags[@]}"} ;;
esac
echo "install: no interpreter (PowerShell 7, Windows PowerShell or bash). Install PowerShell 7: https://aka.ms/powershell" >&2
exit 1
