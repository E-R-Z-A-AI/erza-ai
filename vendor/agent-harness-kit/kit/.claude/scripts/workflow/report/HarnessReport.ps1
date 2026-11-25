# One static page of where the harness stands: doctor, tasks, handoff streams, the last verification run, knowledge
# and hook wiring. A view over what the other commands already compute; it holds no state and decides nothing.

$ErrorActionPreference = 'Stop'

. "$PSScriptRoot/DecisionSummary.ps1"

function Get-HarnessReportData {
    param([Parameter(Mandatory)] $Config)

    $root = Get-RepoRoot
    $context = Import-ContextConfig
    $doctor = Invoke-Doctor -Config $Config
    $taskCheck = Test-TaskContracts -RepoRoot $root -ContextConfig $context
    $budgets = @{}
    foreach ($b in $taskCheck.budgets) { $budgets[$b.id] = $b }
    $files = @(Get-KnowledgeFiles -Config $Config)
    $reachable = Get-ReachableKnowledge -Config $Config -Files $files
    $stamp = Join-Path $root '.claude/harness-kit.version'
    $claims = @{}
    foreach ($c in (Get-TaskClaims -RepoRoot $root)) { $claims[$c.key] = ConvertTo-ClaimSummary $c }

    [pscustomobject]@{
        repository   = Split-Path -Leaf $root
        generated    = (Get-Date).ToString('yyyy-MM-dd HH:mm')
        branch       = (Invoke-Native { & git -C $root rev-parse --abbrev-ref HEAD 2>$null })
        head         = (Invoke-Native { & git -C $root rev-parse --short HEAD 2>$null })
        kit          = $(if (Test-Path $stamp) { (Get-Content -Encoding UTF8 -LiteralPath $stamp -TotalCount 1).Trim() })
        doctor       = $doctor
        tasks        = @(Get-TaskContracts -RepoRoot $root | ForEach-Object {
                $budget = $budgets["$($_.scope)/$($_.id)"]
                [pscustomobject]@{
                    id = "$($_.scope)/$($_.id)"; title = $_.title; state = $_.state; owner = $_.owner
                    evidence = Get-TaskEvidence -Task $_ -RepoRoot $root
                    tokens = $(if ($budget) { $budget.tokens }); budget = $(if ($budget) { $budget.budget })
                    claim = $claims["$($_.scope)/$($_.id)"]
                }
            })
        handoff      = @(Get-HandoffEntries | ForEach-Object {
                [pscustomobject]@{ id = $_.id; status = $_.status; owner = $_.owner; agent = $_.fields.agent; next = $_.next; updated = $_.updated; stale = [bool] (Test-HandoffEntryStale -Entry $_ -Config $context) }
            })
        verification = Get-LastVerification -Config $Config
        knowledge    = [pscustomobject]@{
            files       = $files.Count
            lines       = ($files | Measure-Object -Property lines -Sum).Sum
            unreachable = @($files | Where-Object { -not $reachable.Contains($_.path) } | ForEach-Object { $_.path })
            largest     = @($files | Sort-Object lines -Descending | Select-Object -First 5)
            maxLines    = [int] $Config.knowledge.maxLines
        }
        hooks        = (Test-HookWiring).hooks
        decisions    = Get-DecisionSummary -RepoRoot $root -ContextConfig $context
    }
}

function ConvertTo-HarnessReportHtml {
    param([Parameter(Mandatory)] $Data)

    $e = { param($value) [System.Net.WebUtility]::HtmlEncode("$value") }
    $tag = { param($word, $class) "<span class=`"tag $class`">$(& $e $word)</span>" }
    $table = {
        param([string[]] $Headers, $Rows)
        $head = ($Headers | ForEach-Object { if ($_.StartsWith('#')) { "<th class=`"num`">$(& $e $_.Substring(1))</th>" } else { "<th>$(& $e $_)</th>" } }) -join ''
        "<div class=`"scroll`"><table><thead><tr>$head</tr></thead><tbody>$(($Rows | ForEach-Object { "<tr>$($_ -join '')</tr>" }) -join "`n")</tbody></table></div>"
    }
    $messages = { param($Items) "<ul class=`"msgs`">$(($Items | ForEach-Object { "<li>$(& $e $_)</li>" }) -join "`n")</ul>" }
    $evidenceClass = @{ fresh = 'ok'; stale = 'bad'; failed = 'bad'; unknown = 'warn'; none = 'mute' }
    $stateClass = @{ blocked = 'bad'; 'waiting-owner' = 'warn'; review = 'ok'; done = 'ok' }

    $errors = @($Data.doctor.errors); $warnings = @($Data.doctor.warnings)
    $verdict = if ($errors.Count -gt 0) { & $tag 'Failing' 'bad' } elseif ($warnings.Count -gt 0) { & $tag 'Passing with warnings' 'warn' } else { & $tag 'Passing' 'ok' }
    $out = [System.Text.StringBuilder]::new()
    $add = { param($html) [void] $out.AppendLine($html) }

    & $add "<header><h1>$(& $e $Data.repository): agent harness report</h1>"
    & $add "<p class=`"verdict`">$verdict $($errors.Count) error$(if ($errors.Count -ne 1) { 's' }), $($warnings.Count) warning$(if ($warnings.Count -ne 1) { 's' }) from <code>workflow.ps1 doctor</code></p>"
    & $add "<dl class=`"meta`"><div><dt>Commit</dt><dd><code>$(& $e $Data.head)</code> on $(& $e $Data.branch)</dd></div><div><dt>Kit</dt><dd>$(& $e $(if ($Data.kit) { $Data.kit } else { 'no version stamp' }))</dd></div><div><dt>Generated</dt><dd>$(& $e $Data.generated)</dd></div></dl></header>"

    & $add "<section><h2>Doctor</h2>"
    & $add "<h3>Errors <small>broken; doctor exits 1</small></h3>"
    & $add $(if ($errors.Count) { & $messages $errors } else { '<p class="note">None.</p>' })
    & $add "<h3>Warnings <small>unproven; nothing inspected them</small></h3>"
    & $add $(if ($warnings.Count) { & $messages $warnings } else { '<p class="note">None.</p>' })
    & $add "</section>"

    & $add "<section><h2>Tasks <small>$($Data.tasks.Count) open contract$(if ($Data.tasks.Count -ne 1) { 's' })</small></h2>"
    if ($Data.tasks.Count -eq 0) { & $add '<p class="note">No task contracts. Parallel work gets one folder per task under <code>.agents/tasks/</code>; inline work needs none.</p>' }
    else {
        & $add (& $table @('Task', 'Title', 'State', 'Owner', 'Claimed by', 'Evidence', '#Context') @($Data.tasks | ForEach-Object {
                    $when = if ($_.evidence.when) { " <span class=`"note`">$(& $e $_.evidence.when)</span>" }
                    $claim = if (-not $_.claim) { '<span class="note">free</span>' } else { "$(& $e $_.claim.agent)$(if ($_.claim.stale) { " $(& $tag 'Stale' 'warn')" }) <span class=`"note`">until $(& $e $_.claim.expires)</span>" }
                    , @("<td><code>$(& $e $_.id)</code></td>", "<td class=`"wide`">$(& $e $_.title)</td>", "<td>$(& $tag $_.state $(if ($stateClass[$_.state]) { $stateClass[$_.state] } else { 'mute' }))</td>", "<td>$(& $e $_.owner)</td>", "<td>$claim</td>",
                        "<td>$(& $tag $_.evidence.status $evidenceClass[$_.evidence.status])$when</td>", "<td class=`"num`">$(& $e $_.tokens) / $(& $e $_.budget)</td>")
                }))
        & $add '<p class="note">Evidence is what <code>tasks accept</code> recorded, compared with the files under the task''s <code>writes</code> now. Stale: they changed after the pass. Claimed by is the agent holding the task''s lease now, shared by every worktree of this clone; a stale claim is free to take over. Context is routed tokens against the budget.</p>'
    }
    & $add "</section>"

    & $add "<section><h2>Handoff streams <small>$($Data.handoff.Count) open</small></h2>"
    if ($Data.handoff.Count -eq 0) { & $add '<p class="note">No open streams. Work that outlives a session gets one file under <code>.agents/handoff/</code>.</p>' }
    else {
        & $add (& $table @('Stream', 'Status', 'Owner', 'Next step', 'Updated') @($Data.handoff | ForEach-Object {
                    $stale = if ($_.stale) { " $(& $tag 'Stale' 'warn')" }
                    , @("<td><code>$(& $e $_.id)</code></td>", "<td>$(& $tag $_.status $(if ($stateClass[$_.status]) { $stateClass[$_.status] } else { 'mute' }))</td>", "<td>$(& $e $_.owner)</td>", "<td class=`"wide`">$(& $e $_.next)</td>", "<td>$(& $e $_.updated)$stale</td>")
                }))
    }
    & $add "</section>"

    & $add "<section><h2>Last verification run</h2>"
    $run = $Data.verification
    if (-not $run) { & $add '<p class="note">No run recorded on this machine. <code>workflow.ps1 verify -Execute</code> runs the gates the current change needs and keeps the output; runs are local and never committed.</p>' }
    else {
        $result = if ($null -eq $run.passed) { & $tag 'Nothing ran' 'warn' } elseif ($run.passed) { & $tag 'Passed' 'ok' } else { & $tag 'Failed' 'bad' }
        $fresh = switch ($run.evidence) {
            'fresh' { "$(& $tag 'Fresh' 'ok') the paths it covered are unchanged" }
            'stale' { "$(& $tag 'Stale' 'bad') the paths it covered changed since; it proves nothing about the current code" }
            default { "$(& $tag 'Unknown' 'warn') recorded without a fingerprint" }
        }
        & $add "<p>$result at commit <code>$(& $e $(if ($run.head) { $run.head } else { '?' }))</code>, started $(& $e $run.started). $fresh.</p>"
        if ($run.results.Count) {
            & $add (& $table @('Result', 'Operation', 'Command', '#Seconds') @($run.results | ForEach-Object {
                        , @("<td>$(if ($_.passed) { & $tag 'Pass' 'ok' } else { & $tag 'Fail' 'bad' })</td>", "<td>$(& $e $_.operation)</td>", "<td class=`"wide`"><code>$(& $e $_.command)</code></td>", "<td class=`"num`">$(& $e $_.seconds)</td>")
                    }))
        }
        else { & $add '<p class="note">The run executed no command: no scope that owns the changed paths declares one, or every one was skipped. It proves nothing.</p>' }
        if ($run.skipped.Count) { & $add "<p class=`"note`">$($run.skipped.Count) command(s) skipped as optional or downstream.</p>" }
    }
    & $add "</section>"

    $k = $Data.knowledge
    & $add "<section><h2>Knowledge <small>$($k.files) files, $($k.lines) lines</small></h2>"
    & $add (& $table @('Largest files', '#Lines') @($k.largest | ForEach-Object {
                $over = if ($k.maxLines -gt 0 -and $_.lines -gt $k.maxLines) { " $(& $tag "Over $($k.maxLines)" 'warn')" }
                , @("<td><code>$(& $e $_.path)</code>$over</td>", "<td class=`"num`">$($_.lines)</td>")
            }))
    if ($k.unreachable.Count) {
        & $add "<h3>Unreachable <small>no entry document leads to these</small></h3>"
        & $add (& $messages $k.unreachable)
    }
    & $add "</section>"

    $d = $Data.decisions
    & $add "<section><h2>Decision log <small>$($d.entries) entries from $($d.sessions) session$(if ($d.sessions -ne 1) { 's' })$(if ($d.since) { ", since $(& $e $d.since)" })</small></h2>"
    if (-not $d.entries) { & $add '<p class="note">Nothing logged yet. Every hook run and every check appends one line under the clone''s <code>agent-harness/log/</code>.</p>' }
    else {
        $follow = { param($counts) if (-not $counts -or $counts.Count -eq 0) { '<span class="note">none</span>' } else { ($counts.Keys | ForEach-Object { "$(& $e $_): $($counts[$_])" }) -join '; ' } }
        & $add (& $table @('Question', 'Answer') @(
                , @('<td>Task writes the edit hook blocked, and what came next</td>', "<td class=`"wide`">$($d.denies.count): $(& $follow $d.denies.followed)</td>")
                , @('<td>Completion gate blocks, and what came next</td>', "<td class=`"wide`">$($d.stopBlocks.count): $(& $follow $d.stopBlocks.followed)</td>")
                , @('<td>Sessions the gate blocked with no passing check after</td>', "<td class=`"wide`">$(@($d.codeWithoutCheck).Count)$(if (@($d.codeWithoutCheck).Count) { ': ' + (& $e (@($d.codeWithoutCheck) -join ', ')) })</td>")))
        & $add '<p class="note">A check is a <code>verify -Execute</code>, <code>tasks accept</code> or <code>tasks check -Execute</code> that ran a command, in the session or in its checkout while the session was live.</p>'
    }
    & $add "</section>"

    & $add "<section><h2>Hook wiring</h2>"
    $reach = { param($on) if ($on) { & $tag 'Wired' 'ok' } else { & $tag 'Not wired' 'bad' } }
    & $add (& $table @('Hook', 'Event', 'Claude Code', 'Codex') @($Data.hooks | ForEach-Object {
                , @("<td><code>$(& $e $_.script)</code></td>", "<td>$(& $e $_.event)</td>", "<td>$(& $reach $_.claude)</td>", "<td>$(& $reach $_.codex)</td>")
            }))
    & $add '<p class="note">Wired means the settings file names the script under its event and the script exists. Whether a runtime invoked it is something only a session shows.</p>'
    & $add "</section>"

    $template = Get-Content -Encoding UTF8 -Raw -LiteralPath (Join-Path $PSScriptRoot 'template.html')
    $template.Replace('{{title}}', (& $e "$($Data.repository): agent harness report")).Replace('{{body}}', $out.ToString())
}

function Write-HarnessReport {
    param([Parameter(Mandatory)] $Config, [string] $Path)

    if (-not $Path) { $Path = if ($Config.run.PSObject.Properties['reportPath']) { $Config.run.reportPath } else { $null } }
    if (-not $Path) { throw 'no report path: set run.reportPath in .agents/harness/scopes.json (the kit ships artifacts/harness-report.html) or pass one' }
    $full = if ([IO.Path]::IsPathRooted($Path)) { $Path } else { Join-Path (Get-RepoRoot) $Path }
    $data = Get-HarnessReportData -Config $Config
    Write-AtomicFile -Path $full -Value (ConvertTo-HarnessReportHtml -Data $data)
    [pscustomobject]@{ path = $full; data = $data }
}
