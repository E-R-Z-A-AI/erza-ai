# What the completion gate decides from: which changed files are product, which verification commands scopes.json
# names for them, and whether a recorded check covers each file's current content.

. "$PSScriptRoot/../scopes/ScopeModel.ps1"
. "$PSScriptRoot/../metrics/MetricsLog.ps1"
. "$PSScriptRoot/../evidence/Fingerprint.ps1"
. "$PSScriptRoot/../tasks/TaskContracts.ps1"

function Format-PathList {
    param([string[]] $Paths, [int] $Max = 12)
    $list = @($Paths | Select-Object -First $Max)
    $text = $list -join ', '
    if ($Paths.Count -gt $Max) { $text += " and $($Paths.Count - $Max) more" }
    $text
}

function Get-CompletionPlan {
    param([Parameter(Mandatory)][string] $RepoRoot, [string[]] $Paths)
    $config = Import-ScopeConfig
    $scopes = Get-Scopes -Config $config
    $pattern = Get-ProductPattern $config
    $product = @($Paths | Where-Object { $_ -match $pattern })
    $owed = [ordered]@{}
    $covered = [System.Collections.Generic.List[string]]::new()
    # A file an open task's writes name is owed that task's accept commands; the scope's verification only for the rest.
    $root = ($RepoRoot -replace '\\', '/').TrimEnd('/')
    $tasks = @(Get-TaskContracts -RepoRoot $RepoRoot | Where-Object { -not $_.invalid -and $_.worktree -ieq $root -and $_.state -in $script:TaskActiveStates -and @($_.accept).Count })
    foreach ($p in $product) {
        foreach ($task in @($tasks | Where-Object { Test-GlobMatch -Path $p -Globs $_.writes })) {
            foreach ($command in $task.accept) {
                if (-not $owed.Contains("task:$command")) { $owed["task:$command"] = [pscustomobject]@{ name = "task $($task.scope)/$($task.id)"; command = $command; task = "$($task.scope)/$($task.id)" } }
                if (-not $covered.Contains($p)) { $covered.Add($p) }
            }
        }
    }
    foreach ($p in @($product | Where-Object { -not $covered.Contains($_) })) {
        $chain = @(Resolve-ScopeChain -Path $p -Scopes $scopes)
        if ($chain.Count -eq 0) { continue }
        foreach ($name in $chain[-1].verification) {
            $command = $config.commands.PSObject.Properties[$name]
            if (-not $command -or $command.Value.full -or ($command.Value.hostOnly -and (Test-HostOnlySkipped))) { continue }
            if (-not $owed.Contains($name)) { $owed[$name] = [pscustomobject]@{ name = $name; command = $command.Value.command } }
            if (-not $covered.Contains($p)) { $covered.Add($p) }
        }
    }
    [pscustomobject]@{ product = $product; covered = @($covered); owed = @($owed.Values) }
}

# A file is checked when every command recorded against its current content passed at its latest run: a later
# passing test must not hide a failed typecheck of the same file. A check that ran before the last change holds other
# content, so it does not count.
function Get-CheckState {
    param([Parameter(Mandatory)][string] $RepoRoot, [Parameter(Mandatory)] $Plan)
    $current = @{}
    foreach ($line in @(Get-PathBlobs -Root $RepoRoot -Paths $Plan.covered)) { $current[$line] = $true }
    $latest = @{}
    foreach ($e in @(Get-MetricEvents -RepoRoot $RepoRoot -Contains '"hook":"check"')) {
        if ($e.hook -ne 'check' -or "$($e.base)" -ne '.') { continue }
        foreach ($f in @($e.files)) {
            if (-not $current.ContainsKey("$f")) { continue }
            if (-not $latest.ContainsKey("$f")) { $latest["$f"] = @{} }
            $latest["$f"]["$($e.command)"] = $e
        }
    }
    $unchecked = [System.Collections.Generic.List[string]]::new()
    $failed = [System.Collections.Generic.List[object]]::new()
    foreach ($line in $current.Keys) {
        $path = $line.Substring($line.IndexOf(' ') + 1)
        if (-not $latest.ContainsKey($line)) { $unchecked.Add($path); continue }
        $bad = @($latest[$line].Values | Where-Object { $_.decision -ne 'passed' })
        if ($bad.Count) { $unchecked.Add($path); if (-not ($failed | Where-Object { $_ -eq $bad[0] })) { $failed.Add($bad[0]) } }
    }
    [pscustomobject]@{ checked = $unchecked.Count -eq 0; unchecked = @($unchecked | Sort-Object); failed = @($failed) }
}

function Format-GateReason {
    param([Parameter(Mandatory)] $Plan, [Parameter(Mandatory)] $State, [string] $BaseHead, [Parameter(Mandatory)][string] $RepoRoot)
    $head = "$(Invoke-Native { & git -C $RepoRoot rev-parse --verify -q HEAD 2>$null })".Trim()
    $base = if ($BaseHead -and $head -and $BaseHead -ne $head) { " -Base $($BaseHead.Substring(0, [math]::Min(12, $BaseHead.Length)))" } else { '' }
    $runs = ($Plan.owed | ForEach-Object { "$($_.name) ($($_.command))" }) -join '; '
    $accepting = @($Plan.owed | Where-Object { $_.task } | ForEach-Object { $_.task } | Select-Object -Unique)
    $verifying = @($Plan.owed | Where-Object { -not $_.task }).Count -gt 0
    $how = @(
        if ($verifying) { "  sh .claude/scripts/workflow/workflow verify -Execute$base`n(under PowerShell: pwsh .claude/scripts/workflow/workflow.ps1 verify -Execute$base)" }
        foreach ($t in $accepting) { "  sh .claude/scripts/workflow/workflow tasks accept $t`n(under PowerShell: pwsh .claude/scripts/workflow/workflow.ps1 tasks accept $t)" }
    ) -join "`n"
    $list = (@($State.unchecked | Select-Object -First 12) | ForEach-Object { "  - $_" }) -join "`n"
    if ($State.unchecked.Count -gt 12) { $list += "`n  ... and $($State.unchecked.Count - 12) more" }
    $failedLine = if ($State.failed.Count) {
        $f = $State.failed[0]
        "`nThe last recorded check of these files failed: $($f.command) exited $(if ($f.decision -eq 'timeout') { 'on timeout' } else { $f.exit }). Fix it and run the command again, or say why it cannot pass and stop again."
    }
    @"
Product files changed in this session and no recorded check ran after the last change:
$list
From the repository root, run:
$how
It runs $runs and records the command, exit code and duration. A command run by hand is not recorded.$failedLine
This gate blocks once per stop; if the check cannot run here, say so and stop again.
"@
}

# Inside a task's worktree, files this session changed outside the task's writes, by any tool.
function Get-OutsideTaskWrites {
    param([Parameter(Mandatory)][string] $RepoRoot, [Parameter(Mandatory)] $Since)
    $root = ($RepoRoot -replace '\\', '/').TrimEnd('/')
    $outside = [System.Collections.Generic.List[string]]::new()
    $by = [System.Collections.Generic.List[string]]::new()
    foreach ($scope in @(Get-TaskWriteScopes -RepoRoot $RepoRoot | Where-Object { $_.worktree -ieq $root })) {
        foreach ($p in $Since.paths) {
            if (Test-ScopeAllows -Scope $scope -Relative $p) { continue }
            if ((Test-OwnContract -Scope $scope -Relative $p) -and (Test-Path -LiteralPath "$root/$p")) {
                $before = "$(Invoke-Native { & git -C $RepoRoot show "$($Since.head):$p" 2>$null } | Out-String)"
                if ($LASTEXITCODE -eq 0 -and (Test-ContractStateChange $before (Read-TextFile "$root/$p"))) { continue }
            }
            if (-not $outside.Contains($p)) { $outside.Add($p) }
            foreach ($s in $scope.paths) { if (-not $by.Contains($s)) { $by.Add($s) } }
        }
    }
    if ($outside.Count -eq 0) { return $null }
    [pscustomobject]@{ paths = @($outside); by = @($by) }
}

function Format-OutsideWritesReason {
    param([Parameter(Mandatory)] $Outside)
    $list = (@($Outside.paths | Select-Object -First 12) | ForEach-Object { "  - $_" }) -join "`n"
    if ($Outside.paths.Count -gt 12) { $list += "`n  ... and $($Outside.paths.Count - 12) more" }
    @"
Blocked by $($Outside.by -join ', '): this session changed files outside the task's writes (files already changed
when the session started are not counted):
$list
Undo those changes, or if the task needs them, write the request under '## Scope request' in the task's REPORT.md,
set state: blocked, and stop. This blocks once; the commit check refuses these files too.
"@
}
