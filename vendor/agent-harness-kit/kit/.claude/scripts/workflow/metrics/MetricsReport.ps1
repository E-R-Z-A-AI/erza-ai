# workflow metrics: numbers to judge the harness by while working. Git-derived counts per period (commits, docs-only,
# fix-like, with a Check: line, saying work was not run), the baseline for the 14 days before install, and a report
# of the event log since a date compared with that baseline. Counts and names only; never file contents.

. "$PSScriptRoot/MetricsLog.ps1"
. "$PSScriptRoot/../scopes/ScopeModel.ps1"

$script:FixPattern = '(?i)\b(fix|fixes|fixed|bug|bugfix|hotfix|revert|regression)\b'
$script:NotRunPattern = '(?i)\b(not run|did not run|didn''t run|untested|not tested|was not tested|were not run|no tests? (were )?run|without running)\b'
$script:DocsOnlyPattern = '(?i)(\.(md|markdown|txt|rst|adoc)$|^docs?/|^\.agents/)'

function ConvertTo-GitDate {
    param([Parameter(Mandatory)][datetime] $Date)
    $Date.ToString('yyyy-MM-ddTHH:mm:ss')
}

function Get-GitCounts {
    param([Parameter(Mandatory)][string] $Root, [Parameter(Mandatory)][datetime] $Since, [Parameter(Mandatory)][datetime] $Until)
    # git's --since stops at the first older commit it meets, so out-of-order dates (rebases, imports) would be lost;
    # a wide window is read and each commit is kept by its own committer time.
    $wide = ConvertTo-GitDate $Since.AddDays(-90)
    $raw = (@(Invoke-Native { & git -C $Root -c core.quotepath=off log --no-merges "--since=$wide" '--format=%x1e%H%x1f%ct%x1f%s%x1f%b%x1f' --name-only 2>$null }) -join "`n")
    $from = [DateTimeOffset]::new($Since).ToUnixTimeSeconds(); $to = [DateTimeOffset]::new($Until).ToUnixTimeSeconds()
    $commits = 0; $docsOnly = 0; $fix = 0; $check = 0; $notRun = 0
    foreach ($record in ($raw -split [char]0x1e)) {
        if (-not $record.Trim()) { continue }
        $parts = $record -split [char]0x1f
        if ($parts.Count -lt 5) { continue }
        $time = [int64]$parts[1]
        if ($time -lt $from -or $time -ge $to) { continue }
        $commits++
        $subject = $parts[2]; $body = $parts[3]
        $files = @($parts[4] -split "`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ })
        if ($files.Count -and -not @($files | Where-Object { $_ -notmatch $script:DocsOnlyPattern }).Count) { $docsOnly++ }
        if ($subject -match $script:FixPattern) { $fix++ }
        if ($body -match '(?im)^Check:[ \t]*\S') { $check++ }
        if ("$subject`n$body" -match $script:NotRunPattern) { $notRun++ }
    }
    $days = [math]::Max(1, [math]::Round(($Until - $Since).TotalDays, 2))
    [pscustomobject]@{ since = $Since.ToString('yyyy-MM-dd'); until = $Until.ToString('yyyy-MM-dd'); days = $days
        commits = $commits; docsOnly = $docsOnly; fixLike = $fix; withCheck = $check; notRun = $notRun }
}

# The install date the stamp records; the earliest commit that added the stamp when the stamp has none.
function Get-InstallDate {
    param([Parameter(Mandatory)][string] $Root)
    $stamp = Join-Path $Root '.claude/harness-kit.version'
    if ((Test-Path $stamp) -and ((Read-TextFile $stamp) -match '\s(\d{4}-\d\d-\d\d)')) { return [datetime]::ParseExact($Matches[1], 'yyyy-MM-dd', $null) }
    [datetime]::Today
}

function Invoke-MetricsBaseline {
    param([Parameter(Mandatory)][string] $Root, [int] $Days = 14)
    $until = Get-InstallDate -Root $Root
    $counts = Get-GitCounts -Root $Root -Since $until.AddDays(-$Days) -Until $until
    $dir = Get-MetricsDirectory -RepoRoot $Root
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
    $path = Join-Path $dir 'baseline.json'
    Write-TextLines $path (ConvertTo-StableJson $counts)
    $counts | Add-Member -NotePropertyName path -NotePropertyValue (ConvertTo-RelativePath $path) -PassThru
}

function Get-Median {
    param([double[]] $Values)
    if (-not $Values -or $Values.Count -eq 0) { return $null }
    $s = @($Values | Sort-Object)
    if ($s.Count % 2) { $s[[int][math]::Floor($s.Count / 2)] } else { ($s[$s.Count / 2 - 1] + $s[$s.Count / 2]) / 2 }
}

function Get-EventSummary {
    param([Parameter(Mandatory)] $Events)
    $sessions = @($Events | Where-Object { $_.hook -eq 'session-brief' -and $_.decision -eq 'start' } | ForEach-Object { $_.session } | Select-Object -Unique)
    $blocks = @($Events | Where-Object { $_.hook -eq 'completion-gate' -and $_.decision -like 'block*' })
    $followed = @($blocks | Where-Object {
            $b = $_
            @($Events | Where-Object { $_.hook -eq 'check' -and $_.decision -eq 'passed' -and $_.root -eq $b.root -and "$($_.time)" -gt "$($b.time)" }).Count
        }).Count
    $checks = @($Events | Where-Object { $_.hook -eq 'check' })
    $latency = [ordered]@{}
    foreach ($h in 'session-brief', 'guard-edits', 'completion-gate') {
        $ms = @($Events | Where-Object { $_.hook -eq $h -and $null -ne $_.ms } | ForEach-Object { [double]$_.ms })
        $latency[$h] = if ($ms.Count) { [pscustomobject]@{ runs = $ms.Count; medianMs = [math]::Round((Get-Median $ms)); maxMs = [math]::Round(($ms | Measure-Object -Maximum).Maximum) } }
    }
    # The last usage event of a session holds its running totals.
    $usage = @($Events | Where-Object { $_.hook -eq 'session-usage' } | Group-Object session | ForEach-Object { $_.Group[-1] })
    $commitChecks = @($Events | Where-Object { $_.hook -eq 'commit-check' })
    [pscustomobject]@{
        sessions            = $sessions.Count
        gateBlocks          = $blocks.Count
        blocksThenPassed    = $followed
        checks              = $checks.Count
        checksPassed        = @($checks | Where-Object { $_.decision -eq 'passed' }).Count
        checksFailed        = @($checks | Where-Object { $_.decision -ne 'passed' }).Count
        checkMedianSeconds  = Get-Median @($checks | ForEach-Object { [double]$_.seconds })
        failOpen            = @($Events | Where-Object { $_.decision -eq 'fail-open' }).Count
        protectedFindings   = @($Events | Where-Object { ($_.hook -eq 'guard-edits' -and @($_.kinds) -contains 'protected') -or ($_.hook -eq 'commit-check' -and [int]$_.protected -gt 0) }).Count
        commitRefusals      = @($commitChecks | Where-Object { $_.decision -eq 'refused' }).Count
        denyHits            = [int](($usage | ForEach-Object { [int]$_.denies } | Measure-Object -Sum).Sum)
        acceptPassed        = @($Events | Where-Object { $_.hook -eq 'accept' -and $_.decision -eq 'passed' }).Count
        acceptFailed        = @($Events | Where-Object { $_.hook -eq 'accept' -and $_.decision -eq 'failed' }).Count
        driftFindings       = [int](($Events | Where-Object { $_.hook -eq 'drift' } | ForEach-Object { [int]$_.findings } | Measure-Object -Sum).Sum)
        proposalsCreated    = @($Events | Where-Object { $_.hook -eq 'proposal' -and $_.decision -eq 'created' }).Count
        proposalsAccepted   = @($Events | Where-Object { $_.hook -eq 'proposal' -and $_.decision -eq 'accepted' }).Count
        proposalsRejected   = @($Events | Where-Object { $_.hook -eq 'proposal' -and $_.decision -eq 'rejected' }).Count
        latency             = [pscustomobject]$latency
        usageSessions       = $usage.Count
        inputTokens         = [int64](($usage | ForEach-Object { [int64]$_.input } | Measure-Object -Sum).Sum)
        outputTokens        = [int64](($usage | ForEach-Object { [int64]$_.output } | Measure-Object -Sum).Sum)
        cacheReadTokens     = [int64](($usage | ForEach-Object { [int64]$_.cacheRead } | Measure-Object -Sum).Sum)
        cacheWriteTokens    = [int64](($usage | ForEach-Object { [int64]$_.cacheWrite } | Measure-Object -Sum).Sum)
        costUsd             = $(if (@($usage | Where-Object { $null -ne $_.costUsd }).Count) { [math]::Round((($usage | Where-Object { $null -ne $_.costUsd } | ForEach-Object { [double]$_.costUsd } | Measure-Object -Sum).Sum), 2) })
        costedSessions      = @($usage | Where-Object { $null -ne $_.costUsd }).Count
    }
}

function Format-Rate {
    param($Count, $Days)
    if ($null -eq $Count -or -not $Days) { return 'n/a' }
    '{0:0.##}/day' -f ([double]$Count / [double]$Days)
}

function Format-Share {
    param($Part, $Whole)
    if (-not $Whole) { return 'n/a' }
    '{0:0}%' -f (100.0 * [double]$Part / [double]$Whole)
}

function Invoke-MetricsReport {
    param([Parameter(Mandatory)][string] $Root, [Parameter(Mandatory)][datetime] $Since)
    $now = Get-Date
    $events = @(Get-MetricEvents -RepoRoot $Root | Where-Object { "$($_.time)" -ge $Since.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss') })
    $summary = Get-EventSummary -Events $events
    $git = Get-GitCounts -Root $Root -Since $Since -Until $now
    $baselinePath = Join-Path (Get-MetricsDirectory -RepoRoot $Root) 'baseline.json'
    $base = if (Test-Path $baselinePath) { Read-TextFile $baselinePath | ConvertFrom-Json }

    $rows = [System.Collections.Generic.List[object]]::new()
    $add = { param($name, $now, $before) $rows.Add([pscustomobject]@{ measure = $name; period = "$now"; baseline = $(if ($null -eq $before) { '' } else { "$before" }) }) }
    & $add 'commits' "$($git.commits) ($(Format-Rate $git.commits $git.days))" $(if ($base) { "$($base.commits) ($(Format-Rate $base.commits $base.days))" })
    & $add 'docs-only commits' "$($git.docsOnly) ($(Format-Share $git.docsOnly $git.commits))" $(if ($base) { "$($base.docsOnly) ($(Format-Share $base.docsOnly $base.commits))" })
    & $add 'fix-like commits' "$($git.fixLike) ($(Format-Share $git.fixLike $git.commits))" $(if ($base) { "$($base.fixLike) ($(Format-Share $base.fixLike $base.commits))" })
    & $add 'commits with a Check: line' "$($git.withCheck) ($(Format-Share $git.withCheck $git.commits))" $(if ($base) { "$($base.withCheck) ($(Format-Share $base.withCheck $base.commits))" })
    & $add 'commit bodies saying work was not run' "$($git.notRun) ($(Format-Share $git.notRun $git.commits))" $(if ($base) { "$($base.notRun) ($(Format-Share $base.notRun $base.commits))" })
    & $add 'sessions' $summary.sessions $null
    & $add 'gate blocks' $summary.gateBlocks $null
    & $add 'gate blocks followed by a passing check' "$($summary.blocksThenPassed) ($(Format-Share $summary.blocksThenPassed $summary.gateBlocks))" $null
    & $add 'checks run (passed / failed)' "$($summary.checks) ($($summary.checksPassed) / $($summary.checksFailed)), median $($summary.checkMedianSeconds) s" $null
    & $add 'fail-open events' $summary.failOpen $null
    & $add 'protected-path findings' $summary.protectedFindings $null
    & $add 'commits refused by the commit check' $summary.commitRefusals $null
    & $add 'deny hits seen in transcripts' $summary.denyHits $null
    & $add 'task accept (passed / failed)' "$($summary.acceptPassed) / $($summary.acceptFailed)" $null
    & $add 'drift findings' $summary.driftFindings $null
    & $add 'proposals (created / accepted / rejected)' "$($summary.proposalsCreated) / $($summary.proposalsAccepted) / $($summary.proposalsRejected)" $null
    foreach ($h in $summary.latency.PSObject.Properties) {
        & $add "hook latency, $($h.Name)" $(if ($h.Value) { "median $($h.Value.medianMs) ms, max $($h.Value.maxMs) ms over $($h.Value.runs) runs" } else { 'no runs with timing' }) $null
    }
    & $add 'tokens (input / output / cache read / cache write)' "$($summary.inputTokens) / $($summary.outputTokens) / $($summary.cacheReadTokens) / $($summary.cacheWriteTokens) over $($summary.usageSessions) session(s)" $null
    & $add 'cost' $(if ($null -ne $summary.costUsd) { "USD $($summary.costUsd) over $($summary.costedSessions) session(s)" } else { 'not computed: no price in context.json modelPrices for the models seen' }) $null

    $stamp = $now.ToString('yyyy-MM-dd')
    $md = @("# Harness metrics $stamp", '',
        "Period: $($Since.ToString('yyyy-MM-dd')) to $stamp ($($git.days) days). Baseline: $(if ($base) { "$($base.since) to $($base.until), the $($base.days) days before install (workflow metrics baseline)" } else { 'none recorded; run workflow metrics baseline' }).",
        'Events come from .agents/metrics/events.jsonl in this checkout; git counts from the commits in the period.', '',
        '| Measure | Period | Baseline |', '|---|---|---|')
    $md += @($rows | ForEach-Object { "| $($_.measure) | $($_.period) | $($_.baseline) |" })
    $dir = Join-Path (Get-MetricsDirectory -RepoRoot $Root) 'summaries'
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
    $path = Join-Path $dir "$stamp.md"
    Write-TextLines $path $md
    [pscustomobject]@{ since = $Since.ToString('yyyy-MM-dd'); git = $git; events = $summary; baseline = $base; rows = @($rows); path = ConvertTo-RelativePath $path }
}
