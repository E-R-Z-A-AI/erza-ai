# Which interpreter runs the harness on this machine, sourced by the hook launcher, the workflow entrypoint and
# install.sh so the three cannot disagree. Order: PowerShell 7, Windows PowerShell 5.1 (Windows only: WSL can see
# powershell.exe but cannot hand it Linux paths), then the bash port. HARNESS_INTERPRETER=pwsh|powershell|bash forces one.

harness_interpreter() {
    case "${HARNESS_INTERPRETER:-}" in pwsh|powershell|bash) echo "$HARNESS_INTERPRETER"; return ;; esac
    if command -v pwsh >/dev/null 2>&1; then echo pwsh; return; fi
    case "$(uname -s 2>/dev/null)" in
        MINGW*|MSYS*|CYGWIN*) if command -v powershell.exe >/dev/null 2>&1; then echo powershell; return; fi ;;
    esac
    if command -v bash >/dev/null 2>&1; then echo bash; else echo none; fi
}

# Runs a .ps1 with the PowerShell harness_interpreter named; ExecutionPolicy Bypass because 5.1 refuses scripts by default.
harness_run_ps1() {
    interpreter=$1; shift
    case "$interpreter" in
        pwsh) exec pwsh -NoProfile -NonInteractive -File "$@" ;;
        powershell) exec powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$@" ;;
    esac
    return 1
}
