# install.ps1 -Replace: what an existing agent setup is, and moving it into an archive the repository can restore from.

$script:AgentSetupPaths = @('AGENTS.md', 'CLAUDE.md', '.claude', '.codex', '.agents', '.agent', '.cursor/rules', '.cursorrules',
    '.github/copilot-instructions.md', '.github/instructions', '.windsurfrules', '.windsurf/rules', '.clinerules', '.roo/rules',
    '.roomodes', '.kiro/steering', '.amazonq/rules', '.junie/guidelines.md', 'GEMINI.md', 'agent-os')
$script:KitOwnedPaths = @('AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '.claude', '.codex', '.agents')

function Get-ReplacementPlan {
    param([Parameter(Mandatory)][string] $Root, [string] $ArchiveDir, [switch] $Force)

    # Over the current layout these paths are this kit's, filled in by the repository: replacing them is not a
    # replacement but a loss, and a second -Replace must find nothing.
    $current = (Test-Path (Join-Path $Root '.claude/scripts/workflow/workflow.ps1')) -and (Test-Path (Join-Path $Root '.agents/harness/scopes.json'))
    $names = @($script:AgentSetupPaths | Where-Object { -not ($current -and $script:KitOwnedPaths -contains $_) })
    $names += @(Get-ChildItem -LiteralPath $Root -Force -Filter '.aider*' | ForEach-Object Name | Sort-Object)
    $found = @($names | Where-Object { Test-Path -LiteralPath (Join-Path $Root $_) } | ForEach-Object {
            $folder = Test-Path -LiteralPath (Join-Path $Root $_) -PathType Container
            [pscustomobject]@{ path = $_; folder = $folder; display = if ($folder) { "$_/" } else { $_ } }
        })

    if (-not $ArchiveDir) { $ArchiveDir = ".harness-archive/$([datetime]::UtcNow.ToString('yyyyMMddTHHmmssZ'))" }
    $archiveFull = (Get-FullPath $ArchiveDir $Root).TrimEnd('\', '/')
    $archive = (Get-RelativePath $Root $archiveFull) -replace '\\', '/'
    $refusal = $null
    if ($archive -eq '.' -or $archive.StartsWith('..') -or [IO.Path]::IsPathRooted($archive)) {
        $refusal = "the archive folder must be inside the repository: $ArchiveDir."
    }
    elseif ($script:AgentSetupPaths | Where-Object { $archive -eq $_ -or $archive.StartsWith("$_/") }) {
        $refusal = "the archive folder $archive is itself an agent setup path and would be replaced."
    }
    elseif ((Test-Path -LiteralPath $archiveFull) -and (Get-ChildItem -LiteralPath $archiveFull -Force | Select-Object -First 1)) {
        $refusal = "the archive folder $archive already holds files; name another with -ArchiveDir."
    }

    $dirty = @()
    $ignored = @()
    if ($found.Count -gt 0) {
        $paths = @($found.path)
        $status = @(Invoke-Native { & git -C $Root -c core.quotepath=off status --porcelain --untracked-files=all -- @paths 2>$null })
        if ($LASTEXITCODE -ne 0) {
            if (-not $refusal -and -not $Force) { $refusal = 'this folder is not a git work tree, so nothing shows what the archive replaced; make it one and commit, or pass -Force.' }
        }
        else {
            $dirty = @($status | ForEach-Object { "$_".Substring(3).Trim('"') } | Where-Object { $_ })
            if ($dirty.Count -gt 0 -and -not $refusal -and -not $Force) {
                $refusal = "uncommitted changes in the agent setup: $($dirty -join ', '). Commit or stash them first, or pass -Force."
            }
            # A file ignored where it was would become committable inside the archive; the archive keeps it ignored.
            $ignored = @(Invoke-Native { & git -C $Root -c core.quotepath=off ls-files --others --ignored --exclude-standard --directory -- @paths 2>$null } | Where-Object { $_ })
        }
    }

    [pscustomobject]@{ found = $found; archive = $archive; dirty = $dirty; ignored = $ignored; refusal = $refusal; current = $current }
}

function Invoke-Replacement {
    param([Parameter(Mandatory)][string] $Root, [Parameter(Mandatory)] $Plan, [string] $KitVersion)

    if ($Plan.found.Count -eq 0) { Write-Host 'found  no agent setup to replace'; return $null }
    foreach ($item in $Plan.found) { Write-Host "found  $($item.display)" }
    $archiveFull = Join-Path $Root $Plan.archive
    New-Item -ItemType Directory -Path $archiveFull -Force | Out-Null

    $stampPath = Join-Path $Root '.claude/harness-kit.version'
    $previous = if (Test-Path $stampPath) { "an earlier Agent Harness Kit ($((Get-Content -Encoding UTF8 -TotalCount 1 $stampPath).Trim())) and any other agent instructions listed" } else { 'agent instructions from another setup' }
    $rows = $Plan.found | ForEach-Object { "| ``$($_.display)`` | ``$($Plan.archive)/$($_.display)`` |" }
    $restore = $Plan.found | ForEach-Object {
        # The kit wrote its own file in each kit-owned place; it goes before the old one comes back.
        if ($script:KitOwnedPaths -contains $_.path) { "Remove-Item -LiteralPath '$($_.path)' -Recurse -Force -ErrorAction SilentlyContinue" }
        "Move-Item -LiteralPath '$($Plan.archive)/$($_.path)' -Destination '$($_.path)'"
    }
    $fence = '```'
    Write-TextLines (Join-Path $archiveFull 'ARCHIVE.md') @"
# Archived agent setup

Moved here on $([datetime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')) by ``install.ps1 -Replace`` of the Agent Harness Kit $KitVersion, before
a fresh install. The repository carried $previous; two sets of rules would have reached the same agents, so the old
set was moved here, not deleted. ``install.ps1 -Update`` is the alternative that keeps an earlier kit's content.

| Was | Now |
|---|---|
$($rows -join "`n")

## Restore

If the move was committed, ``git revert`` of that commit restores everything. Otherwise run this from the repository root:

${fence}powershell
$($restore -join "`n")
$fence
"@
    if ($Plan.ignored.Count -gt 0) {
        Write-TextLines (Join-Path $archiveFull '.gitignore') @($Plan.ignored | ForEach-Object { "/$_" })
    }

    foreach ($item in $Plan.found) {
        $to = Join-Path $archiveFull $item.path
        New-Item -ItemType Directory -Path (Split-Path $to -Parent) -Force | Out-Null
        Move-Item -LiteralPath (Join-Path $Root $item.path) -Destination $to
        Write-Host "move   $($item.display) -> $($Plan.archive)/$($item.display)"
    }
    $Plan.archive
}

# Tracked text outside the archive that names a moved path the repository will no longer have. Reported, never
# rewritten: only a person or /harness-init knows what the reference should point at now.
$script:MentionScanSkip = '^(\.harness-archive|node_modules|vendor|dist|build|out|target|bin|obj|\.git)/|/(node_modules|vendor)/'
$script:MentionScanMaxBytes = 512KB
$script:MentionPlanLimit = 50
# Where a mention is executed, not read: a moved path there breaks a build or a job instead of leaving a dead link.
$script:RunsLocations = [ordered]@{
    '^\.github/workflows/|^\.gitlab-ci\.yml$|^azure-pipelines[^/]*\.ya?ml$|^\.circleci/|(^|/)Jenkinsfile$' = 'CI workflow'
    '(^|/)package\.json$'                                                                              = 'package script'
    '(^|/)Makefile$'                                                                                   = 'Makefile'
    '^([^/]+|(build|scripts|ci|eng|tools)/.+)\.(ps1|sh)$'                                              = 'script'
}

function Get-RunsKind([string] $File) {
    foreach ($pattern in $script:RunsLocations.Keys) { if ($File -match $pattern) { return $script:RunsLocations[$pattern] } }
    $null
}

# $ExistsUnder is where a named path must exist to stay valid: the repository after the move, the kit's own files
# before it (what the kit installs again in a moved place is still there afterwards).
function Find-StaleMentions {
    param([Parameter(Mandatory)][string] $Root, [Parameter(Mandatory)] $Plan, [Parameter(Mandatory)][string] $ExistsUnder)

    $patterns = @($Plan.found | ForEach-Object {
            $escaped = [regex]::Escape($_.path)
            if ($_.folder) { "(?<![\w.-])$escaped/[^\s'""``)\]<>{}*?|]*" } else { "(?<![\w.-])$escaped(?![\w-])" }
        })
    if ($patterns.Count -eq 0) { return @() }
    $mention = [regex]::new(($patterns -join '|'))
    $moving = @($Plan.found | ForEach-Object { $_.display })
    $files = @(Invoke-Native { & git -C $Root -c core.quotepath=off ls-files 2>$null })
    $found = foreach ($file in $files) {
        if (-not $file -or $file.StartsWith("$($Plan.archive)/") -or $file -match $script:MentionScanSkip) { continue }
        if (@($moving | Where-Object { $file -eq $_ -or ($_.EndsWith('/') -and $file.StartsWith($_)) }).Count) { continue }
        $full = Join-Path $Root $file
        if (-not (Test-Path -LiteralPath $full -PathType Leaf) -or (Get-Item -LiteralPath $full).Length -gt $script:MentionScanMaxBytes) { continue }
        $bytes = [IO.File]::ReadAllBytes($full)
        if ([Array]::IndexOf($bytes, [byte] 0) -ge 0) { continue }
        $lines = $script:Utf8.GetString($bytes) -split "`r?`n"
        $runs = [bool] (Get-RunsKind $file)
        for ($i = 0; $i -lt $lines.Count; $i++) {
            foreach ($match in $mention.Matches($lines[$i])) {
                $path = $match.Value.TrimEnd('.', ',', ':', ';')
                $end = $match.Index + $match.Length
                # A placeholder or glob follows (<scope>, **): only the folder before it is a path to test.
                if ($end -lt $lines[$i].Length -and '<{*?'.Contains([string] $lines[$i][$end])) { $path = $path.Substring(0, $path.LastIndexOf('/') + 1) }
                try { $exists = Test-Path -LiteralPath (Join-Path $ExistsUnder $path) } catch { $exists = $true }
                if (-not $exists) { [pscustomobject]@{ file = $file; line = $i + 1; path = $path; runs = $runs } }
            }
        }
    }
    # What would break comes first, so a capped list never hides it.
    @($found | Sort-Object @{ Expression = 'runs'; Descending = $true }, file, line, path -Unique)
}

function Format-StaleMention($Item, [string] $Outcome) {
    if ($Item.runs) { return "$(Get-RunsKind $Item.file) $($Item.file) line $($Item.line) runs $($Item.path), which $Outcome" }
    "$($Item.file) line $($Item.line) names $($Item.path), which $Outcome"
}

# For -Plan: the mentions as the JSON carries them, capped, and the same in words on stderr so stdout stays one JSON.
function Get-PlannedMentions {
    param([Parameter(Mandatory)][string] $Root, [Parameter(Mandatory)] $Plan, [Parameter(Mandatory)][string] $KitSource)

    $all = @(Find-StaleMentions -Root $Root -Plan $Plan -ExistsUnder $KitSource)
    $shown = @($all | Select-Object -First $script:MentionPlanLimit)
    foreach ($item in $shown) { [Console]::Error.WriteLine((Format-StaleMention $item 'will be moved')) }
    if ($all.Count -gt $shown.Count) { [Console]::Error.WriteLine("... and $($all.Count - $shown.Count) more") }
    [pscustomobject]@{
        mentions      = @($shown | ForEach-Object { [pscustomobject]@{ file = $_.file; line = $_.line; path = $_.path; runs = $_.runs } })
        mentionsTotal = $all.Count
    }
}

function Write-StaleMentions {
    param([Parameter(Mandatory)][string] $Root, [Parameter(Mandatory)] $Plan)

    $stale = @(Find-StaleMentions -Root $Root -Plan $Plan -ExistsUnder $Root)
    foreach ($item in $stale) {
        $label = if ($item.runs) { 'breaks' } else { 'stale ' }
        Write-Host "$label $(Format-StaleMention $item "was moved to $($Plan.archive)/")"
    }
    if ($stale.Count -eq 0) { return }
    $rows = $stale | ForEach-Object { "| ``$($_.file):$($_.line)`` | ``$($_.path)`` | $(Get-RunsKind $_.file) |" }
    Add-TextLine (Join-Path $Root "$($Plan.archive)/ARCHIVE.md") @"

## Still pointing at a moved path

Tracked files outside this archive that name a path moved here; fix each by hand or with ``/harness-init``. A row
with a kind in the last column is executed (CI, scripts): it fails until fixed.

| Where | Names | Executed by |
|---|---|---|
$($rows -join "`n")
"@
}
