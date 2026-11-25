# Which interpreter the hooks get on this machine, decided as scripts/workflow/interpreter.sh decides it, and what that
# costs. Doctor itself runs under PowerShell, so it answers for the hooks and the sh entrypoints, not for itself.

function Get-HookInterpreter {
    $forced = $env:HARNESS_INTERPRETER
    $name = if ($forced -in 'pwsh', 'powershell', 'bash') { $forced }
            elseif (Get-Command pwsh -ErrorAction SilentlyContinue) { 'pwsh' }
            elseif ((Test-OnWindows) -and (Get-Command powershell.exe -ErrorAction SilentlyContinue)) { 'powershell' }
            else { 'bash' }
    $reduced = switch ($name) {
        'pwsh' { $null }
        'powershell' { 'nothing is missing; each hook starts in about 2-5 s instead of 1-1.5 s. Install PowerShell 7 (https://aka.ms/powershell) for speed' }
        'bash' { 'hooks and tasks claim/release/claims, handoff show, commit-check and commit-hook run in the bash port; doctor, route, impact, verify, budget, tasks check/accept, handoff validate/close, build-index, check-index, skills and report need PowerShell (https://aka.ms/powershell)' }
    }
    $label = @{ pwsh = 'PowerShell 7 (pwsh)'; powershell = 'Windows PowerShell 5.1'; bash = 'the bash port' }[$name]
    [pscustomobject]@{ hooks = $name; label = $label; forced = [bool]$forced; reduced = $reduced }
}
