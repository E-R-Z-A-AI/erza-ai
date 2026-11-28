# Task contracts: .agents/tasks/<scope>/<task>/CONTRACT.md, machine fields in the frontmatter.
# Dot-sourced by workflow.ps1 (tasks check) and by the guard-edits hook and the completion gate, so both read one parser.

$script:TaskActiveStates = @('claimed', 'active', 'review')
$script:TaskOpenStates = @('draft', 'ready') + $script:TaskActiveStates + @('blocked')
# Accept commands that show the code compiles or is tidy, not that the goal is met.
$script:BuildOnlyPattern = '(?i)^\s*(\S*[\\/])?(dotnet\s+(build|restore|format)|msbuild|cargo\s+(build|check|clippy|fmt)|go\s+(build|vet)|gofmt|tsc(\s|$)|npx\s+tsc|(npm|pnpm|yarn|bun)\s+(run\s+)?(build|lint|typecheck|type-check|check-types|format)|eslint|prettier|ruff(\s+(check|format))?|flake8|black|mypy|pyright|mvn\s+(compile|package\s+-DskipTests)|gradle\w*\s+(build|assemble)\s+-x\s+test|make(\s+build)?\s*$)'
$script:TaskListFields =@('writes', 'reads_first', 'needs', 'provides', 'updates_docs')

. "$PSScriptRoot/../evidence/Fingerprint.ps1"
. "$PSScriptRoot/TaskClaims.ps1"
. "$PSScriptRoot/TaskBaseline.ps1"
. "$PSScriptRoot/../checks/CheckRunner.ps1"
. "$PSScriptRoot/../scopes/ScopeModel.ps1"

function Get-TasksRoot {
    param([string] $RepoRoot)
    Join-Path $RepoRoot '.agents\tasks'
}

# Never throws: the writes guard parses every contract on every edit, so one broken file must not stop the repository.
# What could not be read is in `invalid`, and the guard then allows only that contract to be edited.
function ConvertFrom-TaskContract {
    param([Parameter(Mandatory)][System.IO.FileInfo] $File, [Parameter(Mandatory)][string] $RepoRoot)

    $folder = (Split-Path -Parent $File.FullName)
    $relativeFolder = ($folder.Substring($RepoRoot.Length).TrimStart('\', '/') -replace '\\', '/')
    $problems = [System.Collections.Generic.List[string]]::new()
    $text = try { Get-Content -Encoding UTF8 -Raw -LiteralPath $File.FullName -ErrorAction Stop } catch { $problems.Add("unreadable: $($_.Exception.Message)"); '' }
    $match = [regex]::Match("$text", '(?s)^---\r?\n(.*?)\r?\n---')
    $fields = @{}
    if ($match.Success) {
        foreach ($line in ($match.Groups[1].Value -split '\r?\n')) {
            if ($line -match '^([a-z_]+):\s*(.*)$') { $fields[$Matches[1]] = ($Matches[2] -replace '\s+#.*$', '').Trim() }
        }
    }
    $lists = @{}
    foreach ($name in $script:TaskListFields) {
        $raw = $fields[$name]
        $lists[$name] = if ($raw) { @($raw.Trim('[', ']') -split ',' | ForEach-Object { $_.Trim().Trim('"', "'") } | Where-Object { $_ }) } else { @() }
    }
    $acceptBlock = [regex]::Match("$text", '(?s)```accept\r?\n(.*?)```')
    $accept = if ($acceptBlock.Success) { @($acceptBlock.Groups[1].Value -split '\r?\n' | ForEach-Object { $_.Trim() } | Where-Object { $_ -and -not $_.StartsWith('#') }) } else { @() }
    # The fields a task must not change live in contract.json; a contract from before 2.0.0 keeps them in CONTRACT.md.
    $acceptHost = @()
    $machinePath = Join-Path $folder 'contract.json'
    $machine = if (Test-Path -LiteralPath $machinePath) {
        try { Read-TextFile $machinePath | ConvertFrom-Json } catch { $problems.Add("contract.json is not valid JSON: $($_.Exception.Message)"); $null }
    }
    if ($machine) {
        $lists.writes = @($machine.writes | Where-Object { $_ } | ForEach-Object { "$_".Trim() })
        $lists.updates_docs = @($machine.updates_docs | Where-Object { $_ } | ForEach-Object { "$_".Trim() })
        $accept = @($machine.accept | Where-Object { $_ } | ForEach-Object { "$_".Trim() })
        $acceptHost = @($machine.accept_host | Where-Object { $_ } | ForEach-Object { "$_".Trim() })
    }
    $budget = 0
    if ($fields.context_budget -and -not [int]::TryParse($fields.context_budget, [ref]$budget)) {
        $problems.Add("context_budget '$($fields.context_budget)' is not a whole number")
    }

    [pscustomobject]@{
        id             = $fields.id
        scope          = $fields.scope
        title          = $fields.title
        state          = $fields.state
        owner          = $fields.owner
        worktree       = if ($fields.worktree) { ($fields.worktree -replace '\\', '/').TrimEnd('/') } else { $null }
        context_budget = $budget
        writes         = $lists.writes
        reads_first    = $lists.reads_first
        needs          = $lists.needs
        provides       = $lists.provides
        updates_docs   = $lists.updates_docs
        accept         = $accept
        acceptHost     = $acceptHost
        folder         = $relativeFolder
        machine        = $(if (Test-Path -LiteralPath $machinePath) { "$relativeFolder/contract.json" } else { $null })
        size           = $fields.size
        path           = "$relativeFolder/CONTRACT.md"
        fields         = $fields
        invalid        = if ($problems.Count -gt 0) { $problems -join '; ' } else { $null }
    }
}

# `path <section sign>Heading` in reads_first is the section from that heading to the next of equal or higher level. A heading
# the file does not have charges the whole file: a budget may overstate, never understate.
function Get-RoutedExcerpt {
    param([Parameter(Mandatory)][string] $Spec, [Parameter(Mandatory)][string] $RepoRoot)
    $parts = $Spec -split (' ' + [char]0xA7), 2
    $full = Join-Path $RepoRoot $parts[0].Trim()
    if (-not (Test-Path -LiteralPath $full -PathType Leaf)) { return $null }
    $text = Get-Content -Encoding UTF8 -Raw -LiteralPath $full
    if ($parts.Count -lt 2) { return $text }
    $heading = [regex]::Escape($parts[1].Trim())
    $start = [regex]::Match($text, "(?m)^(#{1,6})\s+$heading\b.*$")
    if (-not $start.Success) { return $text }
    $rest = $text.Substring($start.Index)
    $next = [regex]::Match($rest.Substring($start.Length), "(?m)^#{1,$($start.Groups[1].Value.Length)}\s")
    if ($next.Success) { $rest.Substring(0, $start.Length + $next.Index) } else { $rest }
}

function Get-TaskContracts {
    param([Parameter(Mandatory)][string] $RepoRoot)
    $root = Get-TasksRoot -RepoRoot $RepoRoot
    if (-not (Test-Path -LiteralPath $root)) { return @() }
    @(Get-ChildItem -LiteralPath $root -Filter 'CONTRACT.md' -File -Recurse |
        Where-Object { $_.FullName -notmatch '[\\/]_TEMPLATE[\\/]' -and $_.FullName -notmatch '[\\/]done[\\/]' } |
        Sort-Object FullName | ForEach-Object { ConvertFrom-TaskContract -File $_ -RepoRoot $RepoRoot })
}

function Get-TaskContract {
    param([Parameter(Mandatory)][string] $RepoRoot, [Parameter(Mandatory)][string] $Id)
    $found = @(Get-TaskContracts -RepoRoot $RepoRoot | Where-Object { $_.id -eq $Id -or "$($_.scope)/$($_.id)" -eq $Id })
    if ($found.Count -eq 0) { throw "no open task '$Id'" }
    if ($found.Count -gt 1) { throw "'$Id' names $($found.Count) tasks; use scope/id: $(($found | ForEach-Object { "$($_.scope)/$($_.id)" }) -join ', ')" }
    if ($found[0].invalid) { throw "$($found[0].path) cannot be parsed - $($found[0].invalid); fix it first" }
    $found[0]
}

function ConvertTo-GlobRegex {
    param([Parameter(Mandatory)][string] $Glob)
    $g = ($Glob -replace '\\', '/').TrimStart('./')
    $escaped = [regex]::Escape($g) -replace '\\\*\\\*/', '(?:.*/)?' -replace '\\\*\\\*', '.*' -replace '\\\*', '[^/]*' -replace '\\\?', '.'
    "^(?i)$escaped$"
}

function Test-GlobMatch {
    param([Parameter(Mandatory)][string] $Path, [string[]] $Globs)
    $p = ($Path -replace '\\', '/').TrimStart('./')
    foreach ($glob in $Globs) { if ($p -match (ConvertTo-GlobRegex $glob)) { return $true } }
    $false
}

# shortcut: overlap compares the literal prefix before the first wildcard, same as handoff streams;
# upgrade to real glob intersection if two tasks with different patterns under one directory stop being reported.
function Test-GlobOverlap {
    param([string[]] $A, [string[]] $B)
    foreach ($x in $A) {
        $px = (($x -replace '\\', '/') -split '[*?]', 2)[0]
        foreach ($y in $B) {
            $py = (($y -replace '\\', '/') -split '[*?]', 2)[0]
            if ($px.StartsWith($py, [StringComparison]::OrdinalIgnoreCase) -or $py.StartsWith($px, [StringComparison]::OrdinalIgnoreCase)) { return "$x <> $y" }
        }
    }
    $null
}

# The files a task's acceptance is evidence for: everything its `writes` match, minus its own folder (the report
# and the contract change at acceptance itself).
function Get-TaskFingerprint {
    param([Parameter(Mandatory)] $Task, [Parameter(Mandatory)][string] $Root)

    $files = Get-WorkTreeFiles -Root $Root
    if ($null -eq $files) { return $null }
    $own = "$($Task.folder)/"
    Get-ContentFingerprint -Root $Root -Paths @($files | Where-Object {
            -not $_.StartsWith($own, [StringComparison]::OrdinalIgnoreCase) -and (Test-GlobMatch -Path $_ -Globs $Task.writes) })
}

# What the last `tasks accept` left in REPORT.md, judged against the tree: none, failed, fresh, stale or unknown
# (a pass recorded without a fingerprint, or no git to compare with).
function Get-TaskEvidence {
    param([Parameter(Mandatory)] $Task, [Parameter(Mandatory)][string] $RepoRoot)

    $report = Join-Path $RepoRoot "$($Task.folder)/REPORT.md"
    $marker = if (Test-Path -LiteralPath $report) { [regex]::Match((Get-Content -Encoding UTF8 -Raw -LiteralPath $report), '<!-- accept: (\S+ \S+) (PASS|FAIL)(?: fp:([0-9a-f]+))? -->') }
    if (-not $marker -or -not $marker.Success) { return [pscustomobject]@{ status = 'none'; when = $null; recorded = $null; current = $null } }
    $recorded = $marker.Groups[3].Value
    $current = if ($recorded) { Get-TaskFingerprint -Task $Task -Root $RepoRoot }
    $status = if ($marker.Groups[2].Value -ne 'PASS') { 'failed' }
              elseif (-not $recorded -or -not $current) { 'unknown' }
              elseif ($recorded -eq $current) { 'fresh' }
              else { 'stale' }
    [pscustomobject]@{ status = $status; when = $marker.Groups[1].Value; recorded = $recorded; current = $current }
}

function Test-TaskContracts {
    param([Parameter(Mandatory)][string] $RepoRoot, [Parameter(Mandatory)] $ContextConfig, [switch] $Execute)

    $reran = 0
    $tasks = @(Get-TaskContracts -RepoRoot $RepoRoot)
    $errors = [System.Collections.Generic.List[string]]::new()
    $warnings = [System.Collections.Generic.List[string]]::new()
    $byId = @{}
    foreach ($t in $tasks) {
        if ($t.invalid) { $errors.Add("$($t.path): cannot be parsed - $($t.invalid); until it is fixed, the writes guard allows only this file in the task's worktree") }
        foreach ($f in 'id', 'scope', 'title', 'state', 'owner') { if (-not $t.fields[$f]) { $errors.Add("$($t.path): missing '$f'") } }
        if ($t.state -and $t.state -notin ($script:TaskOpenStates + @('done', 'cancelled'))) { $errors.Add("$($t.path): unknown state '$($t.state)'") }
        if ($t.state -in $script:TaskActiveStates -and -not $t.worktree) { $errors.Add("$($t.path): state '$($t.state)' needs a 'worktree'") }
        if ($t.writes.Count -eq 0 -and $t.state -ne 'cancelled') { $errors.Add("$($t.path): 'writes' is empty - a task that may edit nothing cannot be claimed") }
        if (-not $t.machine -and $t.state -notin 'done', 'cancelled') {
            $warnings.Add("$($t.path): writes, accept and updates_docs are in CONTRACT.md; move them into contract.json beside it, the file a task cannot change")
        }
        $checks = @($t.accept) + @($t.acceptHost)
        if ($checks.Count -and -not @($checks | Where-Object { $_ -notmatch $script:BuildOnlyPattern }).Count) {
            $warnings.Add("$($t.scope)/$($t.id): every accept command only builds, lints or type-checks - add one that checks the goal itself (a test, a request, a query whose answer the task changes)")
        }
        foreach ($doc in @($t.updates_docs | Where-Object { -not (Test-GlobMatch -Path $_ -Globs $t.writes) })) {
            $errors.Add("$($t.path): updates_docs names $doc, which its writes do not cover - the task could not update it; add it to writes")
        }
        # Ids restart per scope (S-001/T-001, S-002/T-001): a bare id in `needs` means the same scope.
        if ($t.id) { $byId["$($t.scope)/$($t.id)"] = $t }
    }

    foreach ($t in $tasks) {
        if ($t.state -in @('review', 'done')) {
            $rerun = "run 'workflow.ps1 tasks accept $($t.scope)/$($t.id)'"
            $evidence = Get-TaskEvidence -Task $t -RepoRoot $RepoRoot
            if ($evidence.status -eq 'none') { $errors.Add("$($t.id): state '$($t.state)' without evidence - $rerun; 'built only' is blocked, not review") }
            elseif ($evidence.status -eq 'failed') { $errors.Add("$($t.id): state '$($t.state)' but the last accept run FAILED - fix it, then $rerun") }
            # done is exempt from freshness: after the merge other work may legitimately move the same files.
            elseif ($t.state -eq 'review' -and $evidence.status -eq 'unknown') { $warnings.Add("$($t.id): evidence carries no fingerprint, so its freshness is unknown - $rerun") }
            elseif ($t.state -eq 'review' -and $evidence.status -eq 'stale') { $errors.Add("$($t.id): files under its writes changed after accept passed (fingerprint $($evidence.recorded), now $($evidence.current)) - the evidence is for other code; $rerun") }
        }
        # The record in REPORT.md is text anyone with a shell can write, fingerprint included; only running the commands
        # again shows it holds. Nothing is written, so CI can run it on any checkout.
        if ($Execute -and $t.state -eq 'review' -and -not $t.invalid) {
            $reran++
            if ($t.accept.Count -eq 0) { $errors.Add("$($t.scope)/$($t.id): state 'review' but the contract has no accept block to re-run") }
            foreach ($r in @(Invoke-AcceptBlock -Task $t -WorkingDirectory (Get-TaskWorkingDirectory -Task $t -RepoRoot $RepoRoot) -Source recheck | Where-Object { $_.exit -ne 0 })) {
                $errors.Add("$($t.scope)/$($t.id): accept command '$($r.command)' exited $($r.exit) when tasks check -Execute ran it again - the passing record in REPORT.md does not hold")
            }
        }
        foreach ($need in $t.needs) {
            if ($need -match '^(.+)@([0-9a-f]{64})$') {
                $file = Join-Path $RepoRoot $Matches[1].Trim()
                if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { $errors.Add("$($t.path): needs '$($Matches[1])' which does not exist"); continue }
                $hash = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
                if ($hash -ne $Matches[2]) { $errors.Add("$($t.id): '$($Matches[1].Trim())' changed since the task was planned (hash moved) - re-verify the task against the new contract") }
                continue
            }
            $parts = $need -split ':', 2
            $ref = $parts[0].Trim()
            $dep = $byId[$(if ($ref.Contains('/')) { $ref } else { "$($t.scope)/$ref" })]
            if (-not $dep) { $errors.Add("$($t.path): needs '$need' but no task '$ref' exists in scope $($t.scope)"); continue }
            $item = if ($parts.Count -gt 1) { $parts[1].Trim() } else { '' }
            if ($item -and -not ($dep.provides | Where-Object { $_ -like "*$item*" })) {
                $errors.Add("$($t.path): needs '$item' but $($dep.id) provides only [$($dep.provides -join ', ')]")
            }
        }
    }

    $open = @($tasks | Where-Object { $_.state -in $script:TaskOpenStates })
    for ($i = 0; $i -lt $open.Count; $i++) {
        for ($j = $i + 1; $j -lt $open.Count; $j++) {
            $clash = Test-GlobOverlap -A $open[$i].writes -B $open[$j].writes
            # Task ids restart per scope (S-001/T-001, S-002/T-001), so a message names scope/id or two streams read as one task.
            if ($clash) { $errors.Add("$($open[$i].scope)/$($open[$i].id) and $($open[$j].scope)/$($open[$j].id) both may write: $clash") }
        }
    }

    $budgets = foreach ($t in $open) {
        $limit = if ($t.context_budget -gt 0) { $t.context_budget } else { $ContextConfig.maximumTokens }
        $chars = 0
        $files = @("$($t.folder)/CONTRACT.md", "$($t.folder)/PROMPT.md", "$($t.folder)/CONTEXT.md") + @($t.reads_first)
        foreach ($f in $files) {
            $excerpt = Get-RoutedExcerpt -Spec $f -RepoRoot $RepoRoot
            if ($null -ne $excerpt) { $chars += $excerpt.Length }
            elseif ($f -notlike '*/CONTEXT.md') { $errors.Add("$($t.path): reads_first names a missing file '$f'") }
        }
        $tokens = [math]::Ceiling($chars / $ContextConfig.charactersPerToken)
        if ($tokens -gt $limit) { $errors.Add("$($t.scope)/$($t.id): routed context is $tokens tokens, over its budget of $limit") }
        [pscustomobject]@{ id = "$($t.scope)/$($t.id)"; state = $t.state; tokens = $tokens; budget = $limit }
    }

    # A claim is a lease, so a stale one is a warning: whoever needs the task takes it over, nothing waits on it.
    $claims = @(Get-TaskClaims -RepoRoot $RepoRoot)
    foreach ($c in $claims) {
        $held = $byId[$c.key]
        if ($c.expired) {
            $warnings.Add("$($c.key): stale claim by $(Format-AgentIdentity $c.owner), lease ran out $($c.expires) - its agent stopped renewing; 'tasks claim $($c.key)' takes it over, 'tasks release $($c.key) -Force' frees it")
        }
        elseif (-not $held -or $held.state -in @('done', 'cancelled')) {
            $warnings.Add("$($c.key): claimed by $(Format-AgentIdentity $c.owner), but this checkout has no open task by that id - release it once the work is merged ('tasks release $($c.key)')")
        }
    }

    [pscustomobject]@{ passed = $errors.Count -eq 0; tasks = $tasks.Count; reran = $reran; errors = @($errors); warnings = @($warnings); budgets = @($budgets); claims = @($claims | ForEach-Object { ConvertTo-ClaimSummary $_ }) }
}

# Runs the contract's ```accept``` commands where the task lives and writes the outcome into REPORT.md.
# The way to review: a report without evidence is 'built only', which is blocked.
# One accept per task at a time: a second would run the same builds in the same tree and interleave its REPORT edit.
function Invoke-TaskAccept {
    param([Parameter(Mandatory)][string] $RepoRoot, [Parameter(Mandatory)][string] $Id, [int] $CommandTimeoutSeconds = 1800)

    $task = Get-TaskContract -RepoRoot $RepoRoot -Id $Id
    if ($task.accept.Count + $task.acceptHost.Count -eq 0) { throw "$($task.path) has no ```accept``` block; a task with nothing to run cannot be accepted" }

    $cwd = Get-TaskWorkingDirectory -Task $task -RepoRoot $RepoRoot
    $lock = Enter-Lock -RepoRoot $cwd -Name "accept-$($task.scope)-$($task.id)" -Seconds ($CommandTimeoutSeconds * ($task.accept.Count + $task.acceptHost.Count) + 60) -WaitSeconds 0
    try { Invoke-AcceptCommands -Task $task -Id $Id -WorkingDirectory $cwd }
    finally { Exit-Lock $lock }
}

# In a sandbox MSBuild worker nodes cannot open their pipes and the build stalls, so dotnet runs on one node there.
function Get-IsolatedCommand {
    param([Parameter(Mandatory)][string] $Command)
    if (-not (Test-HostOnlySkipped)) { return $Command }
    if ($Command -match '^\s*dotnet\s+(build|test|msbuild|publish|pack)\b' -and $Command -notmatch '(^|\s)(-m|-maxcpucount|/m|/maxcpucount)(:|\s|$)') { return "$Command -m:1" }
    $Command
}

function Invoke-AcceptBlock {
    param([Parameter(Mandatory)] $Task, [Parameter(Mandatory)][string] $WorkingDirectory, [string] $Source = 'accept')
    $run = (Import-ScopeConfig).run
    $files = @(Get-TaskChangedFiles -Task $Task -Root $WorkingDirectory)
    $commands = @($Task.accept) + $(if (Test-HostOnlySkipped) { @() } else { @($Task.acceptHost) })
    foreach ($cmd in $commands) {
        $r = Invoke-RecordedCheck -Command (Get-IsolatedCommand $cmd) -WorkingDirectory $WorkingDirectory -RunSettings $run -Source $Source -RepoRoot $WorkingDirectory -Files $files -Name "$($Task.scope)/$($Task.id)"
        $output = "$($r.stdout)`n$($r.stderr)"
        [pscustomobject]@{ command = $cmd; exit = $(if ($r.timedOut) { 124 } else { $r.exitCode }); tail = (($output -split '\r?\n' | Where-Object { $_ } | Select-Object -Last 8) -join "`n") }
    }
}

# The task's `updates_docs` that this change has not touched. The change is everything since the commit that first
# added the task's contract; a contract not committed yet is measured against HEAD.
function Get-UnchangedTaskDocs {
    param([Parameter(Mandatory)] $Task, [Parameter(Mandatory)][string] $Root)
    if (@($Task.updates_docs).Count -eq 0) { return @() }
    $added = @(Invoke-Native { & git -C $Root log --diff-filter=A --format=%H -- "$($Task.folder)/CONTRACT.md" "$($Task.folder)/contract.json" 2>$null })
    $base = if ($added.Count) { "$($added[-1])".Trim() } else { 'HEAD' }
    $label = if ($base -eq 'HEAD') { 'HEAD (the contract is not committed yet)' } else { "the task began ($($base.Substring(0, 9)))" }
    foreach ($doc in $Task.updates_docs) {
        $null = Invoke-Native { & git -C $Root diff --quiet $base -- $doc 2>$null }
        if ($LASTEXITCODE -ne 0) { continue }
        $untracked = @(Invoke-Native { & git -C $Root ls-files --others --exclude-standard -- $doc 2>$null })
        if ($untracked.Count) { continue }
        [pscustomobject]@{ doc = $doc; since = $label }
    }
}

# The files under the task's writes that differ from HEAD, untracked ones included: what an accept run is evidence for.
function Get-TaskChangedFiles {
    param([Parameter(Mandatory)] $Task, [Parameter(Mandatory)][string] $Root)
    $changed = @(Invoke-Native { & git -C $Root -c core.quotepath=off diff --name-only HEAD 2>$null }) +
        @(Invoke-Native { & git -C $Root -c core.quotepath=off ls-files --others --exclude-standard 2>$null })
    @($changed | ForEach-Object { "$_".Trim() } | Where-Object { $_ -and (Test-GlobMatch -Path $_ -Globs $Task.writes) } | Select-Object -Unique)
}

function Get-TaskWorkingDirectory {
    param([Parameter(Mandatory)] $Task, [Parameter(Mandatory)][string] $RepoRoot)
    if ($Task.worktree -and (Test-Path -LiteralPath $Task.worktree)) { $Task.worktree } else { $RepoRoot }
}

function Invoke-AcceptCommands {
    param([Parameter(Mandatory)] $Task, [Parameter(Mandatory)][string] $Id, [Parameter(Mandatory)][string] $WorkingDirectory)

    $cwd = $WorkingDirectory
    $results = @(Invoke-AcceptBlock -Task $Task -WorkingDirectory $cwd)
    $stale = @(Get-UnchangedTaskDocs -Task $Task -Root $cwd)
    $passed = -not ($results | Where-Object { $_.exit -ne 0 }) -and $stale.Count -eq 0

    $reportPath = Join-Path $cwd "$($task.folder)/REPORT.md"
    $baseline = if (Test-Path -LiteralPath $reportPath) { Get-TaskBaseline (Get-Content -Encoding UTF8 -Raw -LiteralPath $reportPath) }
    $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm'
    $fingerprint = Get-TaskFingerprint -Task $task -Root $cwd
    $mark = "$(if ($passed) { 'PASS' } else { 'FAIL' })$(if ($fingerprint) { " fp:$fingerprint" })"
    $lines = @("## Evidence", "<!-- accept: $stamp $mark -->", "Run by ``workflow.ps1 tasks accept`` in ``$cwd`` on $stamp, for $(Format-AgentIdentity (Get-AgentIdentity)).", (Format-BaselineNote $baseline), "")
    foreach ($r in $results) {
        $lines += "- " + $(if ($r.exit -eq 0) { 'PASS' } else { "FAIL ($($r.exit))" }) + " ``$($r.command)``"
        $lines += '  ```'
        $lines += ($r.tail -split "`n" | ForEach-Object { "  $_" })
        $lines += '  ```'
    }
    if (Test-HostOnlySkipped) { foreach ($h in @($task.acceptHost)) { $lines += "- NOT RUN (host-only) ``$h``: this check runs on the host gate after the card" } }
    foreach ($d in $stale) { $lines += "- FAIL updates_docs ``$($d.doc)``: unchanged since $($d.since); a task that names a doc updates it in the same change" }
    $report = if (Test-Path -LiteralPath $reportPath) { Get-Content -Encoding UTF8 -Raw -LiteralPath $reportPath } else { "# $Id report`n" }
    $report = [regex]::Replace($report, '(?s)## Evidence.*?(?=\r?\n## |\z)', '').TrimEnd() + "`n`n" + ($lines -join "`n") + "`n"
    Write-AtomicFile -Path $reportPath -Value $report.TrimEnd("`r", "`n")

    if ($passed) {
        $contractPath = Join-Path $cwd "$($task.folder)/CONTRACT.md"
        $c = Get-Content -Encoding UTF8 -Raw -LiteralPath $contractPath
        $c = [regex]::Replace($c, '(?m)^state:[^\r\n]*', 'state: review', 1)
        Write-AtomicFile -Path $contractPath -Value $c.TrimEnd("`r", "`n")
    }
    [pscustomobject]@{ id = $Id; passed = $passed; fingerprint = $fingerprint; baseline = if ($baseline) { $baseline.status } else { 'none' }; workingDirectory = $cwd; results = @($results | Select-Object command, exit); docsNotUpdated = @($stale | ForEach-Object { $_.doc }); hostOnlyNotRun = @($(if (Test-HostOnlySkipped) { $task.acceptHost })) }
}
