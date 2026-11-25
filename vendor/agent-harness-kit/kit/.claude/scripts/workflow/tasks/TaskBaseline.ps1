# Red first, without new syntax: `tasks claim` runs the accept commands once before any work. A proof that already
# passes shows nothing about this task, and a proof that can never fail leaves no trace when it happens.
# The outcome lives in the task's REPORT.md, so `tasks accept` can say whether the proof was red at claim time.

$script:BaselineMarker = '<!-- baseline: (\S+ \S+) (RED|GREEN|SKIPPED) -->'

function Get-TaskBaseline {
    param([AllowEmptyString()][string] $ReportText)
    $m = [regex]::Match("$ReportText", $script:BaselineMarker)
    if ($m.Success) { [pscustomobject]@{ at = $m.Groups[1].Value; status = $m.Groups[2].Value.ToLowerInvariant() } }
}

function Format-BaselineNote {
    param($Baseline)
    if (-not $Baseline) { return 'Baseline at claim time: none recorded (claimed through the bash port, or before the kit recorded one), so whether this proof was red first is unknown.' }
    switch ($Baseline.status) {
        'red' { "Baseline at claim time ($($Baseline.at)): RED - the proof failed before any work, so passing now shows this task's change." }
        'green' { "Baseline at claim time ($($Baseline.at)): GREEN - the proof already passed before any work, so it proves nothing about this task's change." }
        default { "Baseline at claim time ($($Baseline.at)): SKIPPED (-SkipBaseline) - whether this proof was red first is unknown." }
    }
}

# Runs only for the first claim of a ready task, never for a renewal or a takeover where work may have begun. Commands
# run in order and stop at the first failure, which is enough to call the proof red; each is bound by run.commandTimeoutSeconds.
function Invoke-TaskBaseline {
    param([Parameter(Mandatory)] $Task, [Parameter(Mandatory)][string] $WorkingDirectory, [Parameter(Mandatory)] $RunSettings, [switch] $Skip)

    $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm'
    $status = 'skipped'; $failed = $null
    if (-not $Skip) {
        $status = 'green'
        foreach ($cmd in $Task.accept) {
            $r = Invoke-RecordedCheck -Command $cmd -WorkingDirectory $WorkingDirectory -RunSettings $RunSettings -Source baseline -RepoRoot $WorkingDirectory -Name "$($Task.scope)/$($Task.id)"
            if (-not $r.passed) { $status = 'red'; $failed = if ($r.timedOut) { "``$cmd`` timed out" } else { "``$cmd`` exited $($r.exitCode)" }; break }
        }
    }
    $detail = switch ($status) {
        'red' { "$failed before any work." }
        'green' { "Every accept command passed before any work: the proof is already green." }
        default { 'Skipped; the accept commands were not run.' }
    }
    $reportPath = Join-Path $WorkingDirectory "$($Task.folder)/REPORT.md"
    $report = if (Test-Path -LiteralPath $reportPath) { Get-Content -Encoding UTF8 -Raw -LiteralPath $reportPath } else { "# $($Task.scope)/$($Task.id) report`n" }
    $section = "## Baseline`n<!-- baseline: $stamp $($status.ToUpperInvariant()) -->`nRun by ``workflow.ps1 tasks claim`` on $stamp. $detail"
    $report = [regex]::Replace($report, '(?s)## Baseline.*?(?=\r?\n## |\z)', '').TrimEnd() + "`n`n$section"
    New-Item -ItemType Directory -Path (Split-Path -Parent $reportPath) -Force | Out-Null
    Write-AtomicFile -Path $reportPath -Value $report
    $warning = if ($status -eq 'green') { 'every accept command already passes, so the proof is already green and proves nothing about this task yet; write a check that fails until the work is done, or pass -SkipBaseline for a slow suite' }
    [pscustomobject]@{ status = $status; warning = $warning }
}
