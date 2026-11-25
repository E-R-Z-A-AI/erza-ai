# Installs the harness into a target repository. Runs under PowerShell 7 or Windows PowerShell 5.1; install.sh picks it,
# or installer/install.bash where no PowerShell exists. Copies kit/ file by file; an existing file is kept, because a repo's
# own AGENTS.md, rules and knowledge outrank this kit's skeletons. Hook wiring (.claude/settings.json and
# .codex/hooks.json) is MERGED: the kit's entries are added once, superseded kit entries removed, every other key stays.
#   -Update  replaces the engine (hooks, scripts, skill, commands, HARNESS.md) and keeps every file the repo filled in;
#            what an earlier kit kept under .claude/ moves to .agents/harness/ first
#   -Force   overwrites everything, the repo's own content included; over an earlier layout, run -Update first
#   -Replace moves an earlier kit or another agent setup into -ArchiveDir (default .harness-archive/<UTC time>/) with an
#            ARCHIVE.md, then installs fresh. Refuses uncommitted changes to those paths unless -Force. -Plan prints
#            what it would move as JSON, with the tracked files naming those paths (in words on stderr), and changes
#            nothing; -IgnoreArchive adds the archive to .gitignore
#   -Profile core (default for a new install, and for -Update of a repository whose stamp names none) or full (core plus
#            claims and leases, and the map/ and modules/ folders); -Update keeps the profile the stamp names
#   -NoCommitHook skips the commit-msg check this installs into a git work tree's clone (protected paths, credentials,
#            decisions/, task write scopes); every other clone runs `workflow.ps1 commit-hook install` itself.
#            -CommitHook is accepted from earlier kits and changes nothing
#   -LocalHooks in a linked git worktree, points core.hooksPath at this worktree's own hooks folder instead of the clone's shared one
#   -CommitMetricsSummaries keeps .agents/metrics/ ignored except summaries/, so `workflow metrics report` output can be
#            committed weekly; the event log is never committed

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string] $Target,
    [switch] $Update,
    [switch] $Force,
    [switch] $Replace,
    [string] $ArchiveDir,
    [switch] $IgnoreArchive,
    [switch] $Plan,
    [switch] $CommitHook,
    [switch] $NoCommitHook,
    [switch] $LocalHooks,
    [switch] $CommitMetricsSummaries,
    [Alias('Profile')][ValidateSet('core', 'full')][string] $KitProfile
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'kit/.claude/scripts/workflow/platform/Portability.ps1')

if (-not (Test-Path $Target)) { throw "target does not exist: $Target" }
$targetRoot = (Resolve-Path $Target).Path
. (Join-Path $PSScriptRoot 'kit/.claude/scripts/workflow/doctor/NestedRepositories.ps1')
$parentRefusal = Get-ParentFolderRefusal -RepoRoot $targetRoot
if ($parentRefusal) { throw "$parentRefusal Nothing was changed." }
$source = Join-Path $PSScriptRoot 'kit'
if (-not (Test-Path $source)) { throw "kit not found next to this script: $source" }
if ($Replace -and $Update) { throw '-Replace and -Update are alternatives: -Update keeps what the repository filled in, -Replace archives it. Nothing was changed.' }
if (-not $Replace -and ($Plan -or $ArchiveDir -or $IgnoreArchive)) { throw '-Plan, -ArchiveDir and -IgnoreArchive go with -Replace. Nothing was changed.' }
# A copy bundled inside another repository carries VERSION; git there would describe the host, not the kit.
$versionFile = Join-Path $PSScriptRoot 'VERSION'
if (Test-Path -LiteralPath $versionFile -PathType Leaf) { $version = "$(Get-Content -Encoding UTF8 -LiteralPath $versionFile -TotalCount 1)".Trim() }
else { $version = Invoke-Native { & git -C $PSScriptRoot describe --always --dirty 2>$null } }
if (-not $version) { $version = 'unknown' }

$stampPath = Join-Path $targetRoot '.claude/harness-kit.version'
if (-not $KitProfile) {
    $previous = if (Test-Path -LiteralPath $stampPath) { [regex]::Match((Get-Content -Encoding UTF8 -Raw -LiteralPath $stampPath), 'profile=(core|full)') }
    $KitProfile = if ($previous -and $previous.Success) { $previous.Groups[1].Value } else { 'core' }
}
# Only full installs these skeletons; the engine scripts ship whole in both profiles.
$fullOnly = '^\.agents/(map|modules)/'

if ($Replace) {
    . (Join-Path $PSScriptRoot 'installer/Replacement.ps1')
    $replacement = Get-ReplacementPlan -Root $targetRoot -ArchiveDir $ArchiveDir -Force:$Force
    if ($Plan) {
        $mentions = Get-PlannedMentions -Root $targetRoot -Plan $replacement -KitSource $source
        ConvertTo-StableJson ([pscustomobject]@{ found = @($replacement.found | ForEach-Object { $_.display }); archive = $replacement.archive; dirty = @($replacement.dirty); refusal = $replacement.refusal; mentions = $mentions.mentions; mentionsTotal = $mentions.mentionsTotal })
        exit 0
    }
    if ($replacement.refusal) { throw "$($replacement.refusal) Nothing was changed." }
    $archived = Invoke-Replacement -Root $targetRoot -Plan $replacement -KitVersion $version
}

$wiring = @('.claude/settings.json', '.codex/hooks.json')
$engine = '^(\.claude|\.codex)/hooks/|^\.claude/scripts/|^\.claude/skills/harness-kit/|^\.claude/commands/harness-|^\.agents/HARNESS\.md$'

# Earlier kits kept the repository's own rows and config under .claude/, where a runtime refuses unattended edits.
# Checked before anything is written: a half-migrated repository is how a customized scopes.json gets orphaned.
$moves = [ordered]@{
    '.claude/scripts/workflow/config/scopes.json'  = '.agents/harness/scopes.json'
    '.claude/scripts/workflow/config/context.json' = '.agents/harness/context.json'
    '.claude/hooks/maintenance-map.ps1'            = '.agents/harness/maintenance-rows.ps1'
}
$legacy = @($moves.Keys | Where-Object {
        $old = Join-Path $targetRoot $_
        (Test-Path $old) -and ($_ -notlike '*maintenance-map.ps1' -or (Get-Content -Encoding UTF8 -Raw $old) -match '\$script:MaintenanceRules\s*=')
    })
if ($legacy.Count -gt 0) {
    if (-not $Update) { throw "an earlier kit layout is installed ($($legacy -join ', ')); run with -Update so its rows and config move to .agents/harness/ with the engine. Nothing was changed." }
    $both = @($legacy | Where-Object { Test-Path (Join-Path $targetRoot $moves[$_]) })
    if ($both.Count -gt 0) { throw "both layouts hold the repository's config: $(($both | ForEach-Object { "$_ and $($moves[$_])" }) -join '; '). Merge each old file into its new place, delete the old one, then re-run. Nothing was changed." }
    foreach ($from in $legacy) {
        $new = Join-Path $targetRoot $moves[$from]
        New-Item -ItemType Directory -Path (Split-Path $new -Parent) -Force | Out-Null
        Move-Item (Join-Path $targetRoot $from) $new
        Write-Host "move   $from -> $($moves[$from])"
    }
    Remove-Item (Join-Path $targetRoot '.codex/hooks/maintenance-map.ps1') -ErrorAction SilentlyContinue
    $emptied = Join-Path $targetRoot '.claude/scripts/workflow/config'
    if ((Test-Path $emptied) -and -not (Get-ChildItem $emptied -Force)) { Remove-Item $emptied }
}

$sharedSkills = Test-Path -LiteralPath (Join-Path $targetRoot '.agents/skills') -PathType Container
$copied = 0; $skipped = 0
foreach ($file in Get-ChildItem $source -Recurse -File -Force) {
    $relative = $file.FullName.Substring($source.Length).TrimStart('\', '/') -replace '\\', '/'
    if ($wiring -contains $relative) { continue }
    if ($KitProfile -ne 'full' -and $relative -match $fullOnly) { continue }
    $to = Join-Path $targetRoot $relative
    $replace = $Force -or ($Update -and $relative -match $engine)
    if ((Test-Path $to) -and -not $replace) { Write-Host "skip   $relative (exists)"; $skipped++; continue }
    $dir = Split-Path $to -Parent
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    Copy-Item $file.FullName $to -Force
    Write-Host "copy   $relative"
    $copied++
}

# A shared-skills repository keeps the canonical harness-kit skill in .agents/skills and mirrors it; `skills sync` copies
# the canonical one over the mirrors, so it is refreshed with the engine copy and every mirror follows. Other skills stay.
if ($sharedSkills -and ($Update -or $Force -or -not (Test-Path -LiteralPath (Join-Path $targetRoot '.agents/skills/harness-kit')))) {
    $engineSkill = (Resolve-Path -LiteralPath (Join-Path $targetRoot '.claude/skills/harness-kit')).Path
    $scopesFile = Join-Path $targetRoot '.agents/harness/scopes.json'
    $config = if (Test-Path -LiteralPath $scopesFile) { Get-Content -Encoding UTF8 -Raw $scopesFile | ConvertFrom-Json } else { [pscustomobject]@{} }
    $mirrors = if ($config.PSObject.Properties['skills'] -and $config.skills.PSObject.Properties['mirrors']) { @($config.skills.mirrors) } else { @('.claude/skills', '.gemini/skills') }
    foreach ($skillRoot in @('.agents/skills') + $mirrors) {
        $skillRoot = $skillRoot.Trim('/')
        $dest = Join-Path $targetRoot "$skillRoot/harness-kit"
        if ((Test-Path -LiteralPath $dest) -and (Resolve-Path -LiteralPath $dest).Path -eq $engineSkill) { continue }
        if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Recurse -Force }
        New-Item -ItemType Directory -Path (Split-Path $dest -Parent) -Force | Out-Null
        Copy-Item -LiteralPath $engineSkill -Destination $dest -Recurse
        Write-Host "copy   $skillRoot/harness-kit (shared skill mirror)"
    }
}

# Hooks an earlier kit wired: their entries are the kit's own and go when the wiring is merged.
$retiredHooks = @('require-maintenance', 'remind-maintenance', 'guard-protected-paths', 'guard-task-writes')
$kitHookNames = @(Get-ChildItem (Join-Path $source '.claude/hooks') -Filter '*.ps1' | ForEach-Object { $_.BaseName }) + $retiredHooks

# The oldest layout kept the protected paths inside the guard script itself; read them before the script goes.
$guardPaths = @()
$oldGuard = Join-Path $targetRoot '.claude/hooks/guard-protected-paths.ps1'
if (($Update -or $Force) -and (Test-Path $oldGuard)) {
    $guardPaths = @([regex]::Matches((Read-TextFile $oldGuard), "@\{\s*Pattern\s*=\s*'([^']+)'\s*;\s*Reason\s*=\s*'([^']+)'\s*\}") | ForEach-Object {
            [pscustomobject]@{ Pattern = ($_.Groups[1].Value -replace '^/', '(^|/)'); Reason = $_.Groups[2].Value }
        })
}

# The hook folders are engine: on -Update or -Force a script the kit no longer ships is deleted, so nothing stale runs.
if ($Update -or $Force) {
    $there = Join-Path $targetRoot '.claude/hooks'
    if (Test-Path $there) {
        foreach ($file in Get-ChildItem $there -File) {
            if (-not (Test-Path (Join-Path $source ".claude/hooks/$($file.Name)"))) { Remove-Item -LiteralPath $file.FullName; Write-Host "remove .claude/hooks/$($file.Name) (no longer in the kit)" }
        }
    }
    # Codex wires .claude/hooks/run; the copies an earlier kit kept in .codex/hooks/ are the kit's own.
    if (Test-Path (Join-Path $targetRoot '.codex/hooks')) { Remove-Item -LiteralPath (Join-Path $targetRoot '.codex/hooks') -Recurse -Force; Write-Host 'remove .codex/hooks/ (Codex runs .claude/hooks/run)' }
}

# Claude wires the launcher in exec form (command "git" plus args), so a hook is identified by command and args together.
function Get-HookKey($Hook) { (@($Hook.command) + @($Hook.args) | Where-Object { $null -ne $_ }) -join ' ' }
function Test-KitHook([string] $Key) { [bool]($kitHookNames | Where-Object { $Key -like "*hooks/$_.ps1*" -or $Key -like "*harness-hook $_" }) }

function Merge-HookWiring {
    param([string] $Relative)

    $kit = Get-Content -Encoding UTF8 -Raw (Join-Path $source $Relative) | ConvertFrom-Json
    $path = Join-Path $targetRoot $Relative
    $settings = if (Test-Path $path) { Get-Content -Encoding UTF8 -Raw $path | ConvertFrom-Json } else { [pscustomobject]@{} }
    if (-not $settings.PSObject.Properties['hooks']) { $settings | Add-Member -NotePropertyName hooks -NotePropertyValue ([pscustomobject]@{}) }
    $kitHooks = @{}
    foreach ($hook in @($kit.hooks.PSObject.Properties.Value | ForEach-Object { $_.hooks })) { $kitHooks[(Get-HookKey $hook)] = $hook }
    $current = @($kitHooks.Keys)
    $added = 0; $removed = 0

    # An earlier kit version's command for the same script would run beside the new one; it goes. A current one takes
    # the kit's fields (onFailure) so an update reaches wiring installed before they existed.
    foreach ($eventName in @($settings.hooks.PSObject.Properties.Name | Where-Object { $_ })) {
        $groups = foreach ($group in @($settings.hooks.$eventName | Where-Object { $_ })) {
            $keep = @($group.hooks | Where-Object {
                    $key = Get-HookKey $_
                    $current -contains $key -or -not (Test-KitHook $key)
                } | ForEach-Object { $key = Get-HookKey $_; if ($kitHooks.ContainsKey($key)) { $kitHooks[$key] } else { $_ } })
            $removed += @($group.hooks).Count - $keep.Count
            if ($keep.Count -gt 0) { $group.hooks = $keep; $group }
        }
        $settings.hooks.$eventName = @($groups)
    }

    foreach ($eventName in $kit.hooks.PSObject.Properties.Name) {
        $existing = @($settings.hooks.PSObject.Properties[$eventName].Value | Where-Object { $_ })
        $present = @($existing | ForEach-Object { $_.hooks } | ForEach-Object { Get-HookKey $_ })
        foreach ($group in $kit.hooks.$eventName) {
            $missing = @($group.hooks | Where-Object { $present -notcontains (Get-HookKey $_) })
            if ($missing.Count -eq 0) { continue }
            $copy = [ordered]@{}
            if ($group.PSObject.Properties['matcher']) { $copy.matcher = $group.matcher }
            $copy.hooks = $missing
            $existing += [pscustomobject]$copy
            $added += $missing.Count
        }
        if ($settings.hooks.PSObject.Properties[$eventName]) { $settings.hooks.$eventName = $existing }
        else { $settings.hooks | Add-Member -NotePropertyName $eventName -NotePropertyValue $existing }
    }
    foreach ($eventName in @($settings.hooks.PSObject.Properties.Name | Where-Object { $_ })) {
        if (@($settings.hooks.$eventName).Count -eq 0) { $settings.hooks.PSObject.Properties.Remove($eventName) }
    }

    # Deny rules are added, never removed: a repository may deny more, and an entry it dropped on purpose comes back
    # only if it is missing, which is the one thing the kit can see.
    $denies = 0
    if ($kit.PSObject.Properties['permissions'] -and $kit.permissions.PSObject.Properties['deny']) {
        if (-not $settings.PSObject.Properties['permissions']) { $settings | Add-Member -NotePropertyName permissions -NotePropertyValue ([pscustomobject]@{}) }
        $have = @(if ($settings.permissions.PSObject.Properties['deny']) { $settings.permissions.deny })
        $new = @($kit.permissions.deny | Where-Object { $have -notcontains $_ })
        $denies = $new.Count
        if ($settings.permissions.PSObject.Properties['deny']) { $settings.permissions.deny = @($have + $new) }
        else { $settings.permissions | Add-Member -NotePropertyName deny -NotePropertyValue @($new) }
    }

    $dir = Split-Path $path -Parent
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    Write-TextLines $path (ConvertTo-StableJson $settings)
    Write-Host "hooks  ${Relative}: $added added, $removed superseded removed$(if ($denies) { ", $denies deny rules added" })"
}
foreach ($relative in $wiring) { Merge-HookWiring -Relative $relative }

Write-TextLines $stampPath "$version $(Get-Date -Format 'yyyy-MM-dd') profile=$KitProfile"

# Output of verify -Execute and report (scopes.json run.*); never committed
$ignorePath = Join-Path $targetRoot '.gitignore'
$ignored = if (Test-Path $ignorePath) { @(Get-Content -Encoding UTF8 $ignorePath) } else { @() }
$ignoreLines = @('artifacts/workflow-runs/', 'artifacts/harness-report.html')
# The event log is never committed; with -CommitMetricsSummaries the weekly summaries are, so the whole folder cannot
# be ignored (git cannot re-include a file under an ignored folder).
if ($CommitMetricsSummaries) {
    if ($ignored -contains '.agents/metrics/') {
        $ignored = @($ignored | Where-Object { $_ -ne '.agents/metrics/' })
        Write-TextLines $ignorePath $ignored
        Write-Host 'ignore .agents/metrics/ removed from .gitignore (summaries are committed)'
    }
    $ignoreLines += '.agents/metrics/*', '!.agents/metrics/summaries/'
}
elseif ($ignored -notcontains '.agents/metrics/*') { $ignoreLines += '.agents/metrics/' }
# Tracked by default: the commit then shows each old path renamed into the archive, and every clone can restore it.
if ($IgnoreArchive -and $archived) { $ignoreLines += "/$archived/" }
foreach ($ignoreLine in $ignoreLines) {
    if ($ignored -notcontains $ignoreLine) {
        Add-TextLine $ignorePath $ignoreLine
        Write-Host "ignore $ignoreLine added to .gitignore"
    }
}

# The sh launcher and the bash port break on CRLF, which Git for Windows checks out by default.
$attributesPath = Join-Path $targetRoot '.gitattributes'
$attributes = if (Test-Path $attributesPath) { @(Get-Content -Encoding UTF8 $attributesPath) } else { @() }
foreach ($line in '*.sh text eol=lf', '.claude/hooks/run text eol=lf', '.claude/scripts/workflow/workflow text eol=lf') {
    if ($attributes -notcontains $line) { Add-TextLine $attributesPath $line; Write-Host "attr   $line added to .gitattributes" }
}

# Earlier kits kept the product pattern and the protected paths in maintenance-rows.ps1; scopes.json holds them now.
# A value the repository set there moves over once, when scopes.json has none; the old file is left for the owner.
$rows = Join-Path $targetRoot '.agents/harness/maintenance-rows.ps1'
$scopesPath = Join-Path $targetRoot '.agents/harness/scopes.json'
if (((Test-Path $rows) -or $guardPaths.Count) -and (Test-Path $scopesPath)) {
    $old = & { if (Test-Path $rows) { . $rows }; [pscustomobject]@{ code = $script:CodePattern; protected = @(@($script:ProtectedPaths) + $guardPaths | Where-Object { $_ -and $_.Pattern }) } }
    $scopes = Get-Content -Encoding UTF8 -Raw $scopesPath | ConvertFrom-Json
    $moved = @()
    $earlierDefault = '^(?!\.agents/|\.claude/(?!hooks/)|\.codex/|\.git/).+'
    if ($old.code -and $old.code -ne $earlierDefault -and -not $scopes.PSObject.Properties['productPaths']) {
        $scopes | Add-Member -NotePropertyName productPaths -NotePropertyValue $old.code; $moved += 'productPaths'
    }
    if ($old.protected.Count -and -not $scopes.PSObject.Properties['protectedPaths']) {
        $scopes | Add-Member -NotePropertyName protectedPaths -NotePropertyValue @($old.protected | ForEach-Object { [pscustomobject]@{ pattern = $_.Pattern; reason = $_.Reason } }); $moved += 'protectedPaths'
    }
    if ($moved.Count) { Write-TextLines $scopesPath (ConvertTo-StableJson $scopes); Write-Host "move   maintenance-rows.ps1 -> scopes.json: $($moved -join ', ')" }
}

if ($archived) { Write-StaleMentions -Root $targetRoot -Plan $replacement }

# The commit check is core enforcement, so a git work tree gets the hook unless -NoCommitHook. Each other clone runs
# `workflow.ps1 commit-hook install` itself; doctor and the brief say when it is missing.
$null = Invoke-Native { & git -C $targetRoot rev-parse --is-inside-work-tree 2>$null }
if ($LASTEXITCODE -eq 0 -and -not $NoCommitHook) {
    try { & (Join-Path $targetRoot '.claude/scripts/workflow/workflow.ps1') commit-hook install -LocalHooks:$LocalHooks }
    catch { Write-Warning "commit hook not installed: $($_.Exception.Message)" }
}

Write-Host ''
Write-Host "$copied copied, $skipped skipped -> $targetRoot  (kit $version, profile $KitProfile)"
$existingSpecs = @(Get-ChildItem -Path (Join-Path $targetRoot '.agents/specs') -Filter '*.md' -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^\d{2}-' })
if ($existingSpecs.Count) { Write-Host "$($existingSpecs.Count) numbered spec(s) already in .agents/specs: where doctor reports a missing index row, workflow specs sync-index adds it (and a Status column), marked 'status: unknown - fill in'." -ForegroundColor Yellow }
if ($archived) { Write-Host "archive $archived/" }
Write-Host ''
Write-Host 'Next, in that repo:'
# Git for Windows puts only git on PATH, not its sh, so a PowerShell prompt there needs the .ps1 entrypoint.
$workflow = if ([IO.Path]::DirectorySeparatorChar -ne '\') { 'sh .claude/scripts/workflow/workflow' }
            elseif ($PSVersionTable.PSVersion.Major -ge 6) { 'pwsh .claude/scripts/workflow/workflow.ps1' }
            else { 'powershell -ExecutionPolicy Bypass -File .claude/scripts/workflow/workflow.ps1' }
Write-Host "  git add -A ; $workflow build-index ; $workflow doctor"
if (-not $Update) { Write-Host '  then open it in Claude Code and run  /harness-init   (Codex: trust the hooks in /hooks first)' }
