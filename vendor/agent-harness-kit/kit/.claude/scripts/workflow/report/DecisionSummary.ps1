# What the metrics log says about whether the hooks help: what followed each edit warning and each gate block, and
# which sessions the gate blocked with no passing check after.

. "$PSScriptRoot/../metrics/MetricsLog.ps1"

function Get-DecisionFollowUp {
    param($Entries, [int] $Index, [string[]] $Hooks)
    $after = @($Entries | Select-Object -Skip ($Index + 1))
    @($after | Where-Object { $_.hook -in $Hooks }) | Select-Object -First 1
}

function Add-Count([System.Collections.Specialized.OrderedDictionary] $Counts, [string] $Key) { $Counts[$Key] = 1 + [int] $Counts[$Key] }

# Whether a check of $Hooks ran for a session at or after $After (default: the session's first entry): one carrying the
# session id, or one with no session in the same checkout no later than $Until (default: the session's last entry).
# The report's "changed code and ran no check" and the Stop hook's request for a verify run both ask this.
function Test-SessionCheck {
    param($Log, [Parameter(Mandatory)][string] $Session, [string] $Root, [string[]] $Hooks, [string] $After, [string] $Until)
    $entries = @($Log | Where-Object { $_.session -eq $Session })
    if (-not $After) { $After = if ($entries.Count) { "$($entries[0].time)" } else { '' } }
    if (-not $Until) { $Until = if ($entries.Count) { "$($entries[-1].time)" } else { '' } }
    [bool] @($Log | Where-Object {
            $_.hook -in $Hooks -and $_.decision -in 'passed', 'failed' -and "$($_.time)" -ge $After -and
            ($_.session -eq $Session -or (-not $_.session -and $_.root -eq $Root -and "$($_.time)" -le $Until))
        }).Count
}

function Get-DecisionSummary {
    param([Parameter(Mandatory)][string] $RepoRoot, $ContextConfig)

    $log = @(Get-MetricEvents -RepoRoot $RepoRoot)

    $denied = [ordered]@{}; $denies = 0
    $stopped = [ordered]@{}; $blocks = 0
    $sessions = @($log | Where-Object { $_.session } | Group-Object session)
    foreach ($group in $sessions) {
        $entries = @($group.Group)
        for ($i = 0; $i -lt $entries.Count; $i++) {
            $e = $entries[$i]
            if ($e.hook -eq 'guard-edits' -and $e.decision -in 'warn', 'deny' -and @($e.kinds) -contains 'task-writes') {
                $denies++
                $next = Get-DecisionFollowUp -Entries $entries -Index $i -Hooks 'guard-edits', 'completion-gate'
                Add-Count $denied $(if (-not $next) { 'nothing after' }
                    elseif ($next.hook -eq 'completion-gate') { 'stop' }
                    elseif ($next.decision -in 'warn', 'deny') { 'another warning' }
                    elseif (@($next.paths) -match '(^|/)REPORT\.md$') { 'scope request in REPORT.md' }
                    else { 'an edit inside the writes' })
            }
            if ($e.hook -eq 'completion-gate' -and $e.decision -like 'block*') {
                $blocks++
                $rest = @($entries | Select-Object -Skip ($i + 1))
                $nextStop = @($rest | Where-Object { $_.hook -eq 'completion-gate' }) | Select-Object -First 1
                $until = if ($nextStop) { [array]::IndexOf($rest, $nextStop) } else { $rest.Count }
                $checks = @($rest | Select-Object -First $until | Where-Object { $_.hook -eq 'check' })
                $passing = @($log | Where-Object { $_.hook -eq 'check' -and $_.decision -eq 'passed' -and "$($_.time)" -gt "$($e.time)" -and $_.root -eq $e.root -and (-not $nextStop -or "$($_.time)" -lt "$($nextStop.time)") }).Count -gt 0
                Add-Count $stopped $(if ($passing) { 'a passing check, then stopped' } elseif ($checks.Count) { 'a failing check, then stopped' }
                    elseif ($nextStop) { 'stopped again without a check' } else { 'nothing after' })
            }
        }
    }

    # Sessions the gate blocked where no passing check followed: the work ended without the check it asked for.
    $codeWithoutCheck = @(foreach ($group in $sessions) {
            $first = @($group.Group | Where-Object { $_.hook -eq 'completion-gate' -and $_.decision -like 'block*' }) | Select-Object -First 1
            if (-not $first) { continue }
            $passed = @($log | Where-Object { $_.hook -eq 'check' -and $_.decision -eq 'passed' -and $_.root -eq $first.root -and "$($_.time)" -gt "$($first.time)" }).Count
            if (-not $passed) { $group.Name }
        })

    [pscustomobject]@{
        entries          = $log.Count
        since            = $(if ($log.Count) { "$($log[0].time)" })
        sessions         = $sessions.Count
        denies           = [pscustomobject]@{ count = $denies; followed = $denied }
        stopBlocks       = [pscustomobject]@{ count = $blocks; followed = $stopped }
        codeWithoutCheck = $codeWithoutCheck
    }
}
