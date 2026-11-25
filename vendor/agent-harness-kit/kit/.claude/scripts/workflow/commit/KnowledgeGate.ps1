# The knowledge checks doctor runs, repeated at commit time when the commit touches them: a repository once carried
# handoff files over their limit and a breached knowledge budget for weeks, because only doctor looked.
. "$PSScriptRoot/../doctor/InstructionSize.ps1"

function Test-KnowledgeTouched {
    param([string[]] $Staged)
    @($Staged | Where-Object { $_ -match '^\.agents/' -or $_ -match $script:InstructionFilePattern }).Count -gt 0
}

# The pre-commit hook: a stale index is rebuilt and staged so it lands in this commit. A task's writes cannot include the
# generated index, so a task worktree leaves it to the orchestrator. Never refuses.
function Update-StaleIndex {
    param([Parameter(Mandatory)][string] $RepoRoot, [string[]] $Staged, [switch] $TaskHeld)

    if ($TaskHeld -or -not (Test-KnowledgeTouched -Staged $Staged)) { return }
    try {
        $config = Import-ScopeConfig
        if (-not (Test-KnowledgeIndex -Config $config)) { return }
        $built = Write-KnowledgeIndex -Config $config
        Invoke-Native { & git -C $RepoRoot add -f -- $built.path 2>&1 } | Out-Null
        Write-Host "refresh-index: the generated index was stale; rebuilt and staged $($built.path)." -ForegroundColor Yellow
    }
    catch { Write-Host "refresh-index: the generated index is stale and could not be rebuilt ($($_.Exception.Message)); run workflow.ps1 build-index." -ForegroundColor Yellow }
}

# The commit-msg fallback, for a clone without the pre-commit hook: a warning, never a refusal.
function Get-StaleIndexWarning {
    param([string[]] $Staged, [switch] $TaskHeld)

    if ($TaskHeld -or -not (Test-KnowledgeTouched -Staged $Staged)) { return $null }
    try { $problem = Test-KnowledgeIndex -Config (Import-ScopeConfig) } catch { return $null }
    if ($problem) { "the generated index is stale and this commit does not carry it - run workflow.ps1 build-index and commit it (workflow.ps1 commit-hook install adds the hook that does this itself)" }
}

function Get-StagedKnowledgeErrors {
    param([Parameter(Mandatory)][string] $RepoRoot, [string[]] $Staged, [switch] $TaskHeld)

    if (-not (Test-KnowledgeTouched -Staged $Staged)) { return @() }
    $found = [System.Collections.Generic.List[string]]::new()
    try {
        $config = Import-ScopeConfig
        foreach ($item in (Test-HandoffEntries)) { $found.Add("$item - shorten it, or close the stream if the work is finished (workflow.ps1 handoff close <id>)") }
        foreach ($item in (Test-InstructionFileSize -TrackedFiles (Get-TrackedFiles))) { $found.Add($item) }
    }
    catch { $found.Add("a knowledge check could not run: $($_.Exception.Message)") }
    if ($found.Count -gt 0) { $found.Insert(0, 'this commit touches .agents/ or an instruction file, so its knowledge checks run here: over-limit handoff files once sat in a repository for weeks until doctor ran') }
    @($found)
}
