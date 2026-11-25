# Entry point. Dispatch only - every command lives in its own feature folder.
#
#   help              the list of commands (help.txt)
#   route <path|scope-id...>  which scopes own these paths (a scope id stands for its paths), their entry files, what to read,
#                     what the change owes; -Json is the stable pointer: schema, scopes[], entryFiles, docs, context, verification
#   impact [-Base]    the same for everything Git reports as changed, plus downstream scopes
#   verify            the gate list for the current change; -Execute runs it
#   budget <path...>  estimate the context selected by routing
#   handoff <action>  show [paths...], validate, or close <id> - one entry per work stream
#   tasks new <S-xxx>/<T-xxx> "<title>"  scaffold a task from _TEMPLATE, ids and title filled in
#   tasks check       every open task contract: fields, needs vs provides (or path@sha256), writes overlap, budget, evidence;
#                     -Execute re-runs the accept block of every task in review and writes nothing
#   tasks accept <S-xxx/T-xxx> run the contract's ```accept``` commands where the task lives; evidence into REPORT.md; review on pass
#   tasks claim|release <S-xxx/T-xxx>  take, renew or give back a task's lease for this agent; tasks claims lists them;
#                     a first claim runs the accept commands once (-SkipBaseline skips) and warns when they already pass
#   commit-check      the staged change and its message (the commit-msg hook): protected paths, credentials, task
#                     write scopes; -Range <base>..HEAD checks pushed commits in CI
#   commit-hook install  install that commit-msg hook (and the pre-commit one that refreshes a stale index) into this clone
#   refresh-index     what the pre-commit hook runs: rebuild and stage a stale generated index
#   build-index       regenerate .agents/index.generated.json
#   check-index       fail when that index no longer matches the repo
#   doctor            everything, split into broken and unproven
#   report [path]     one static HTML page of all of it; -Json prints the data instead
#   inventory         one compact text of the repository for /harness-init: folders, manifests, CI, tests, size tier
#   edges [-FromSource]  the scope edges in force; -FromSource suggests edges from imports and usings, with evidence

#Requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory, Position = 0)]
    [ValidateSet('help', 'route', 'impact', 'verify', 'handoff', 'tasks', 'build-index', 'check-index', 'doctor', 'report', 'commit-check', 'commit-hook', 'refresh-index', 'inventory', 'edges', 'drift', 'propose', 'proposals', 'metrics', 'skills', 'specs')]
    [string] $Command,

    [Parameter(Position = 1, ValueFromRemainingArguments)]
    [string[]] $Paths,

    [string] $Base,
    [switch] $Execute,
    [switch] $IncludeDownstream,
    [switch] $IncludeTests,
    [switch] $Full,
    [switch] $Json,
    [switch] $Force,
    [switch] $FromSource,
    [switch] $SkipBaseline,
    [switch] $LocalHooks,
    [string] $MessageFile,
    [string] $Range,
    [string] $Since,
    [string] $Session
)

$ErrorActionPreference = 'Stop'

if ($Command -eq 'help') { Get-Content -Encoding UTF8 -LiteralPath "$PSScriptRoot/help.txt"; return }

. "$PSScriptRoot/platform/Portability.ps1"
. "$PSScriptRoot/impact/ImpactPlan.ps1"
. "$PSScriptRoot/impact/VerificationRunner.ps1"
. "$PSScriptRoot/doctor/Doctor.ps1"
. "$PSScriptRoot/context/ContextBudget.ps1"
. "$PSScriptRoot/context/HandoffEntries.ps1"
. "$PSScriptRoot/tasks/TaskContracts.ps1"
. "$PSScriptRoot/tasks/TaskScaffold.ps1"
. "$PSScriptRoot/report/HarnessReport.ps1"
. "$PSScriptRoot/commit/CommitGuard.ps1"
. "$PSScriptRoot/metrics/MetricsLog.ps1"
. "$PSScriptRoot/inventory/Inventory.ps1"
. "$PSScriptRoot/scopes/SourceEdges.ps1"
. "$PSScriptRoot/docs/DriftReport.ps1"
. "$PSScriptRoot/proposals/Proposals.ps1"
. "$PSScriptRoot/skills/SharedSkills.ps1"
. "$PSScriptRoot/specs/SpecIndex.ps1"
. "$PSScriptRoot/metrics/MetricsReport.ps1"

function Write-Section {
    param([string] $Title, [string[]] $Lines, [string] $Empty = 'none')

    Write-Host ''
    Write-Host $Title -ForegroundColor Cyan
    if (-not $Lines -or $Lines.Count -eq 0) { Write-Host "  $Empty"; return }
    foreach ($line in $Lines) { Write-Host "  $line" }
}

function Show-ImpactPlan {
    param($Plan)

    Write-Section 'Changed paths' @($Plan.changedPaths)
    Write-Section 'Scopes changed directly' @($Plan.directScopes)
    Write-Section 'Impacted downstream' @($Plan.impactedScopes | Where-Object { $Plan.directScopes -notcontains $_ })
    if ($Plan.protectedTouched.Count -gt 0) {
        Write-Section 'PROTECTED scopes touched' @($Plan.protectedTouched)
    }
    Write-Section 'Entry files' @($Plan.entryFiles)
    Write-Section 'Read before working' @($Plan.context)
    Write-Section 'Docs the touched scopes name (update them when the change closes)' @($Plan.maintenanceDebts)
    Write-Section 'Paths no scope owns' @($Plan.unownedPaths)
    Write-Section 'Verification plan' @($Plan.verification | ForEach-Object {
            $flags = @()
            if ($_.optional) { $flags += 'optional' }
            if ($_.reason -eq 'downstream') { $flags += 'downstream' }
            $suffix = if ($flags) { "  [$($flags -join ', ')]" } else { '' }
            "$($_.operation): $($_.command)  ($($_.workingDirectory))$suffix"
        })
}

# `--since <date>` as well as -Since: the sh entrypoint passes arguments through unchanged.
$at = [array]::IndexOf(@($Paths), '--since')
if ($at -ge 0) {
    if ($at + 1 -ge @($Paths).Count) { throw '--since needs a date' }
    $Since = $Paths[$at + 1]
    $Paths = @(for ($i = 0; $i -lt $Paths.Count; $i++) { if ($i -ne $at -and $i -ne $at + 1) { $Paths[$i] } })
}

$config = Import-ScopeConfig

switch ($Command) {
    'route' {
        if (-not $Paths) { throw 'route needs at least one path or scope id' }
        $ids = @($config.scopes | ForEach-Object { $_.id })
        $targets = @(foreach ($p in $Paths) { if ($ids -contains $p -and -not (Test-Path -LiteralPath (Join-Path (Get-RepoRoot) $p))) { @($config.scopes | Where-Object { $_.id -eq $p })[0].paths } else { $p } })
        $plan = Get-ImpactPlan -Paths $targets -Config $config
        if ($Json) { ConvertTo-StableJson $plan; break }
        Show-ImpactPlan -Plan $plan
    }

    'impact' {
        $changed = Get-ChangedPaths -Base $Base
        if ($changed.Count -eq 0) { Write-Host 'No Git changes.'; break }
        $plan = Get-ImpactPlan -Paths $changed -Config $config
        if ($Json) { ConvertTo-StableJson $plan; break }
        Show-ImpactPlan -Plan $plan
    }

    'verify' {
        $paths = if ($Paths) { $Paths } else { Get-ChangedPaths -Base $Base }
        if ($paths.Count -eq 0) {
            if (-not $Execute) { Write-Host 'No Git changes - nothing to verify.'; break }
            Write-Host 'NOTHING RAN: git reports no change, so there was nothing to verify. This is not a pass.' -ForegroundColor Yellow
            Add-MetricEvent -RepoRoot (Get-RepoRoot) -Hook verify -Decision nothing
            exit 2
        }
        $plan = Get-ImpactPlan -Paths $paths -Config $config
        if (-not $Execute) {
            Show-ImpactPlan -Plan $plan
            Write-Host ''
            Write-Host 'Nothing was run. Add -Execute to run it (-IncludeDownstream, -IncludeTests, -Full widen the set).' -ForegroundColor Yellow
            break
        }
        $report = Invoke-VerificationPlan -Plan $plan.verification -Config $config -Paths $paths -IncludeDownstream:$IncludeDownstream -IncludeTests:$IncludeTests -Full:$Full
        Write-Section 'Skipped' @($report.skipped | ForEach-Object { "$($_.command)  - $($_.why)" })
        Write-Host ''
        Write-Host "Evidence: $(ConvertTo-RelativePath $report.reportPath)"
        Add-MetricEvent -RepoRoot (Get-RepoRoot) -Hook verify -Decision $(if ($null -eq $report.passed) { 'nothing' } elseif ($report.passed) { 'passed' } else { 'failed' }) -Paths $paths
        if ($null -eq $report.passed) {
            Write-Host 'NOTHING RAN: no command covers these paths (no scope owns them with a verification command, or every one was skipped). This is not a pass; exit 2.' -ForegroundColor Yellow
            exit 2
        }
        if (-not $report.passed) { Write-Host 'A check failed; see the output above and the evidence file.' -ForegroundColor Red; exit 1 }
        Write-Host 'Existing checks passed.' -ForegroundColor Green
    }

    'metrics' {
        $action = if ($Paths) { $Paths[0] } else { 'report' }
        $root = Get-RepoRoot
        $from = if ($Since) { [datetime]::Parse($Since, [Globalization.CultureInfo]::InvariantCulture) } else { (Get-Date).Date.AddDays(-7) }
        switch ($action) {
            'baseline' {
                $b = Invoke-MetricsBaseline -Root $root
                if ($Json) { ConvertTo-StableJson $b; break }
                Write-Host "Baseline $($b.since) to $($b.until) ($($b.days) days before install): $($b.commits) commits, $($b.docsOnly) docs-only, $($b.fixLike) fix-like, $($b.withCheck) with a Check: line, $($b.notRun) saying work was not run. Written to $($b.path)."
            }
            'git' {
                $g = Get-GitCounts -Root $root -Since $from -Until (Get-Date)
                if ($Json) { ConvertTo-StableJson $g; break }
                Write-Host "$($g.since) to $($g.until): $($g.commits) commits, $($g.docsOnly) docs-only, $($g.fixLike) fix-like, $($g.withCheck) with a Check: line, $($g.notRun) saying work was not run."
            }
            'report' {
                $r = Invoke-MetricsReport -Root $root -Since $from
                if ($Json) { ConvertTo-StableJson $r; break }
                $width = ($r.rows | ForEach-Object { $_.measure.Length } | Measure-Object -Maximum).Maximum
                Write-Host ("{0}  {1}  {2}" -f 'Measure'.PadRight($width), "Since $($r.since)", 'Baseline')
                foreach ($row in $r.rows) { Write-Host ("{0}  {1}  {2}" -f $row.measure.PadRight($width), $row.period, $row.baseline) }
                Write-Host "Summary written to $($r.path)."
            }
            default { throw 'metrics action must be baseline, report or git' }
        }
    }

    'drift' {
        $result = Invoke-DriftReport -Config $config -Since $(if ($Since) { $Since } else { '7 days ago' })
        if ($Json) { ConvertTo-StableJson $result; break }
        Write-Host "Drift since $($result.since): $($result.findings.Count) finding(s), each counted once, over $($result.docs.Count) doc(s) the scopes name, plus AGENTS.md."
        foreach ($section in @(@('Docs behind their code', $result.staleDocs), @('Named docs that do not exist', $result.missingDocs), @('Stale references (a doc names a path that does not exist)', $result.staleReferences))) {
            if (@($section[1]).Count) { Write-Section "$($section[0]): $(@($section[1]).Count)" @($section[1]) }
        }
        if ($result.written) { Write-Host "Written to $($result.written) for a person to judge; no doc was changed." }
    }

    'skills' {
        $action = if ($Paths) { $Paths[0] } else { 'check' }
        if ($action -notin 'check', 'sync') { throw 'skills action must be check or sync' }
        $result = if ($action -eq 'sync') { Sync-SharedSkills -Config $config } else { Test-SharedSkills -Config $config }
        if ($Json) { ConvertTo-StableJson $result; if ($action -eq 'check' -and $result.issues.Count) { exit 1 }; break }
        if ($result.skills.Count -eq 0) { Write-Host 'No shared skills: .agents/skills/<name>/SKILL.md holds them.'; break }
        Write-Host "$($result.skills.Count) shared skill(s) mirrored into $($result.mirrors -join ', ')."
        foreach ($issue in $result.issues) { Write-Host "  $(if ($action -eq 'sync') { 'rewrote' } else { 'out of sync' }): $(Format-SharedSkillIssue $issue)" }
        if ($action -eq 'check' -and $result.issues.Count) { exit 1 }
    }

    'specs' {
        $action = if ($Paths) { $Paths[0] } else { 'sync-index' }
        if ($action -ne 'sync-index') { throw 'specs action must be sync-index' }
        $result = Invoke-SpecIndexSync
        if ($result.added.Count -eq 0) { Write-Host "$($result.specs) numbered spec(s); every index row is there."; break }
        Write-Host "Added to .agents/specs/: $($result.added -join '; '). Each says status: unknown - fill in the real status, phase and scope."
    }

    'propose' {
        if (-not $Paths) { throw 'propose needs the lesson or rule as text: workflow propose "<at most five lines>" -Session <id>' }
        $made = New-Proposal -RepoRoot (Get-RepoRoot) -Text (($Paths -join ' ') -replace '\\n', "`n") -Session $Session
        Write-Host "Proposed in $($made.file) (session $($made.session)). The owner accepts or rejects it with workflow proposals accept|reject <file>."
    }

    'proposals' {
        $action = if ($Paths) { $Paths[0] } else { 'list' }
        switch ($action) {
            'list' {
                $all = @(Get-Proposals -RepoRoot (Get-RepoRoot))
                if ($Json) { ConvertTo-StableJson $all; break }
                if ($all.Count -eq 0) { Write-Host 'No proposals.'; break }
                foreach ($p in $all) { Write-Host ("{0,-9} {1}  {2}" -f $p.state, $p.file, $p.first) }
            }
            { $_ -in 'accept', 'reject' } {
                if ($Paths.Count -ne 2) { throw "proposals $action needs one proposal file" }
                $done = Set-ProposalDecision -RepoRoot (Get-RepoRoot) -Name $Paths[1] -Decision $(if ($action -eq 'accept') { 'accepted' } else { 'rejected' })
                Write-Host "$($done.decision): $($done.file)$(if ($done.decision -eq 'accepted') { ' - applying it to a doc is your edit' })"
            }
            default { throw 'proposals action must be list, accept or reject' }
        }
    }

    'handoff' {
        $action = if ($Paths) { $Paths[0] } else { 'show' }
        $rest = @($Paths | Select-Object -Skip 1)
        switch ($action) {
            'show' { Show-Handoff -Paths $rest }
            'validate' {
                $errors = @(Test-HandoffEntries)
                ConvertTo-StableJson ([pscustomobject]@{ passed = $errors.Count -eq 0; errors = @($errors) })
                if ($errors.Count -gt 0) { exit 1 }
            }
            'close' {
                if ($rest.Count -ne 1) { throw 'handoff close needs one entry id' }
                Remove-HandoffEntry -Id $rest[0]
            }
            default { throw 'handoff action must be show, validate, or close' }
        }
    }

    'tasks' {
        $action = if ($Paths) { $Paths[0] } else { 'check' }
        switch ($action) {
            'new' {
                if ($Paths.Count -lt 2 -or $Paths.Count -gt 3) { throw 'tasks new needs an id and a title: tasks new S-001/T-001 "what changes"' }
                ConvertTo-StableJson (New-TaskFromTemplate -RepoRoot (Get-RepositoryRoot) -Id $Paths[1] -Title $Paths[2])
            }
            'check' {
                $result = Test-TaskContracts -RepoRoot (Get-RepositoryRoot) -ContextConfig (Import-ContextConfig) -Execute:$Execute
                if ($Execute) { Add-MetricEvent -RepoRoot (Get-RepoRoot) -Hook recheck -Decision $(if ($result.passed) { 'passed' } else { 'failed' }) -Extra @{ reran = $result.reran } }
                ConvertTo-StableJson $result
                if (-not $result.passed) { exit 1 }
            }
            'accept' {
                if ($Paths.Count -ne 2) { throw 'tasks accept needs one task id' }
                $result = Invoke-TaskAccept -RepoRoot (Get-RepositoryRoot) -Id $Paths[1] -CommandTimeoutSeconds $config.run.commandTimeoutSeconds
                Add-MetricEvent -RepoRoot (Get-RepoRoot) -Hook accept -Decision $(if ($result.passed) { 'passed' } else { 'failed' }) -Extra @{ task = $Paths[1] }
                ConvertTo-StableJson $result
                if (-not $result.passed) { exit 1 }
            }
            'claim' {
                Assert-FullProfile 'tasks claim'
                if ($Paths.Count -ne 2) { throw 'tasks claim needs one task id' }
                $minutes = (Import-ContextConfig).claimLeaseMinutes; if (-not $minutes) { $minutes = 240 }
                ConvertTo-StableJson (Invoke-TaskClaim -RepoRoot (Get-RepositoryRoot) -Id $Paths[1] -LeaseSeconds ([int]$minutes * 60) -Force:$Force -RunSettings $config.run -SkipBaseline:$SkipBaseline)
            }
            'release' {
                Assert-FullProfile 'tasks release'
                if ($Paths.Count -ne 2) { throw 'tasks release needs one task id' }
                ConvertTo-StableJson (Invoke-TaskRelease -RepoRoot (Get-RepositoryRoot) -Id $Paths[1] -Force:$Force)
            }
            'claims' {
                Assert-FullProfile 'tasks claims'
                $claims = @(Get-TaskClaims -RepoRoot (Get-RepositoryRoot))
                if ($Json) { ConvertTo-StableJson @($claims | ForEach-Object { ConvertTo-ClaimSummary $_ }); break }
                if ($claims.Count -eq 0) { Write-Host 'No claims.' } else { $claims | ForEach-Object { Write-Host (Format-ClaimLine $_) } }
            }
            default { throw 'tasks action must be new, check, accept, claim, release or claims' }
        }
    }

    'build-index' {
        $written = Write-KnowledgeIndex -Config $config
        Write-Host "Wrote $($written.path): $($written.model.scopes.Count) scopes, $($written.model.edges.Count) edges, $($written.model.knowledge.Count) knowledge files."
    }

    'check-index' {
        $problem = Test-KnowledgeIndex -Config $config
        if ($problem) { Write-Host $problem -ForegroundColor Red; exit 1 }
        Write-Host 'Generated index is current.' -ForegroundColor Green
    }

    'doctor' {
        $report = Invoke-Doctor -Config $config
        if ($Json) { ConvertTo-StableJson $report; if (-not $report.passed) { exit 1 }; break }
        Write-Host ''
        Write-Host ("Checked {0} scopes, {1} tracked files, {2} project edges, {3} knowledge files, {4} architecture terms, {5} retired terms, {6} hook commands, {7} task contracts, {8} skills." -f `
                $report.checked.scopes, $report.checked.trackedFiles, $report.checked.projectEdges, `
                $report.checked.knowledgeFiles, $report.checked.architectureTerms, $report.checked.retiredTerms, `
                $report.checked.hookCommands, $report.checked.tasks, $report.checked.skills)
        Write-Host "Profile: $($report.profile) (.claude/harness-kit.version)."
        Write-Host "Dependency edges: $($report.dependencies)."
        Write-Host "Hooks run under $($report.interpreter.label)$(if ($report.interpreter.forced) { ' (HARNESS_INTERPRETER)' })$(if ($report.interpreter.reduced) { "; without PowerShell 7: $($report.interpreter.reduced)" })."
        Write-Section 'Errors' @($report.errors) 'none'
        Write-Section 'Warnings - green here would be a lie, not a pass' @($report.warnings) 'none'
        Write-Host ''
        if (-not $report.passed) { Write-Host 'DOCTOR FAILED' -ForegroundColor Red; exit 1 }
        Write-Host 'No blocking problems.' -ForegroundColor Green
    }

    'commit-check' {
        $result = if ($Range) { Test-CommitRange -RepoRoot (Get-RepositoryRoot) -Range $Range } else { Test-StagedChanges -RepoRoot (Get-RepositoryRoot) -MessageFile $MessageFile }
        foreach ($w in $result.warnings) { Write-Host "commit-check: $w" -ForegroundColor Yellow }
        $count = { param($pattern) @($result.errors | Where-Object { $_ -match $pattern }).Count }
        Add-MetricEvent -RepoRoot (Get-RepoRoot) -Hook commit-check -Decision $(if ($result.passed) { 'passed' } else { 'refused' }) -Extra @{
            mode = $(if ($Range) { 'range' } else { 'hook' }); protected = (& $count 'protectedPaths'); decisions = (& $count 'human-owned')
            secrets = (& $count 'looks like'); outsideWrites = (& $count 'outside the writes|its own contract|contract\.json'); noCheckLine = @($result.warnings -match "no 'Check:' line").Count
        }
        if ($result.passed) { if ($Range) { Write-Host "commit-check: $($result.commits) commit(s) in $Range checked, no problem found." }; break }
        Write-Host $(if ($Range) { "COMMITS REFUSED by the harness (workflow.ps1 commit-check -Range ${Range}):" } else { 'COMMIT REFUSED by the harness (workflow.ps1 commit-check):' }) -ForegroundColor Red
        foreach ($e in $result.errors) { Write-Host "  $e" }
        exit 1
    }

    'refresh-index' {
        $repo = Get-RepositoryRoot
        $root = ($repo -replace '\\', '/').TrimEnd('/')
        Update-StaleIndex -RepoRoot $repo -Staged @(Get-StagedPaths -RepoRoot $repo) -TaskHeld:(@(Get-TaskWriteScopes -RepoRoot $repo | Where-Object { $_.worktree -eq $root }).Count -gt 0)
    }

    'commit-hook' {
        $action = if ($Paths) { $Paths[0] } else { 'install' }
        if ($action -ne 'install') { throw 'commit-hook action must be install' }
        $done = Install-CommitHook -RepoRoot (Get-RepositoryRoot) -LocalHooks:$LocalHooks
        Write-Host "Installed $($done.installed): every commit in this clone, from any agent or person, runs commit-check with its message."
        if ($done.note) { Write-Host "Note: $($done.note)." -ForegroundColor Yellow }
    }

    'inventory' {
        $length = [int] (Import-ContextConfig).inventoryListLength; if ($length -le 0) { $length = 12 }
        Get-RepositoryInventory -Config $config -ListLength $length | ForEach-Object { Write-Output $_ }
    }

    'edges' {
        $scopes = Get-Scopes -Config $config
        if (@($scopes).Count -lt 2) { Write-Host 'NOTHING TO COMPARE: edges join scopes, and .agents/harness/scopes.json has fewer than two. Write the scopes first.' -ForegroundColor Yellow; exit 2 }
        $graph = Get-ProjectEdges -Config $config -Scopes $scopes
        if (-not $FromSource) {
            Write-Output "Scope edges in force (A -> B: A breaks when B changes):"
            foreach ($s in $scopes) { foreach ($d in $s.dependsOn) { Write-Output "  $($s.id) -> $d  [dependsOn]" } }
            foreach ($e in $graph.edges) { Write-Output "  $($e.from) -> $($e.to)  [manifest]" }
            Write-Output 'edges -FromSource suggests more from the code itself.'
            break
        }
        $source = Get-SourceEdges -Scopes $scopes -TrackedFiles (Get-TrackedFiles) -Root (Get-RepoRoot)
        $compare = Compare-SourceEdges -Source $source -Scopes $scopes -ManifestEdges $graph.edges
        Write-Output "Edges suggested by the source: $($source.files) .cs and JS/TS files read in $($source.scopes.Count) of $(@($scopes).Count) scopes (A -> B: A imports B)"
        if ($source.edges.Count -eq 0) { Write-Output '  none' }
        for ($i = 0; $i -lt $source.edges.Count; $i++) { Write-Output "  $(Format-SourceEdge $source.edges[$i])  [$($compare.known[$i])]" }
        if ($compare.unsupported.Count) {
            Write-Output 'dependsOn with no import in the source read:'
            foreach ($e in $compare.unsupported) { Write-Output "  $($e.from) -> $($e.to)" }
        }
        Write-Output 'Suggestions, not facts: write the ones that hold as dependsOn on the importing scope. Not seen:'
        foreach ($spot in $script:SourceEdgeBlindSpots) { Write-Output "  - $spot" }
        if ($source.ambiguous) { Write-Output "  - $($source.ambiguous) namespace(s) declared in more than one scope, so a using of them was not counted" }
    }

    'report' {
        if ($Json) { ConvertTo-StableJson (Get-HarnessReportData -Config $config); break }
        $written = Write-HarnessReport -Config $config -Path ($Paths | Select-Object -First 1)
        Write-Host "Wrote $(ConvertTo-RelativePath $written.path): $($written.data.doctor.errors.Count) errors, $($written.data.doctor.warnings.Count) warnings, $($written.data.tasks.Count) tasks, $($written.data.handoff.Count) streams."
    }
}
