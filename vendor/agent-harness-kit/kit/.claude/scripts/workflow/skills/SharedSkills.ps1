# Shared skills: one tool-neutral copy of each skill in .agents/skills/<name>/ (SKILL.md and what it names), mirrored as
# plain files into the folder each harness reads. Mirrors are copies, not symlinks: a symlink needs a privilege on
# Windows and git stores it as text there. `skills check` fails when a mirror differs; `skills sync` rewrites it.
# Codex reads .agents/skills itself, so it needs no mirror by default; add `.codex/skills` to `skills.mirrors` to get one.

. "$PSScriptRoot/../scopes/ScopeModel.ps1"

$script:SharedSkillsFolder = '.agents/skills'
$script:DefaultSkillMirrors = @('.claude/skills', '.gemini/skills')

function Get-SkillMirrors {
    param($Config)
    if ($Config.PSObject.Properties['skills'] -and $Config.skills.PSObject.Properties['mirrors']) { @(ConvertTo-StringArray $Config.skills.mirrors) } else { $script:DefaultSkillMirrors }
}

# Relative path -> SHA-256 of every file under a skill folder.
function Get-SkillDigests([string] $Directory) {
    $digests = @{}
    $base = (Resolve-Path -LiteralPath $Directory).Path.TrimEnd('\', '/')
    foreach ($file in Get-ChildItem -LiteralPath $Directory -Recurse -File -Force) {
        $digests[($file.FullName.Substring($base.Length + 1) -replace '\\', '/')] = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
    }
    $digests
}

function Get-SharedSkillNames([string] $Root) {
    $source = Join-Path $Root $script:SharedSkillsFolder
    if (-not (Test-Path -LiteralPath $source -PathType Container)) { return @() }
    @(Get-ChildItem -LiteralPath $source -Directory | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'SKILL.md') } | Sort-Object Name | ForEach-Object Name)
}

# One issue per skill and mirror that does not match the source: missing, or differs (naming the files).
function Test-SharedSkills {
    param([Parameter(Mandatory)] $Config, [string] $Root = (Get-RepoRoot))

    $names = @(Get-SharedSkillNames $Root)
    $mirrors = @(Get-SkillMirrors $Config)
    $issues = [System.Collections.Generic.List[object]]::new()
    foreach ($name in $names) {
        $source = Get-SkillDigests (Join-Path $Root "$script:SharedSkillsFolder/$name")
        foreach ($mirror in $mirrors) {
            $target = Join-Path $Root "$mirror/$name"
            if (-not (Test-Path -LiteralPath $target -PathType Container)) { $issues.Add([pscustomobject]@{ skill = $name; mirror = $mirror; kind = 'missing'; files = @() }); continue }
            $have = Get-SkillDigests $target
            $files = @(@($source.Keys) + @($have.Keys) | Sort-Object -Unique | Where-Object { $source[$_] -ne $have[$_] })
            if ($files.Count) { $issues.Add([pscustomobject]@{ skill = $name; mirror = $mirror; kind = 'differs'; files = $files }) }
        }
    }
    [pscustomobject]@{ skills = $names; mirrors = $mirrors; issues = @($issues) }
}

function Format-SharedSkillIssue($Issue) {
    $what = if ($Issue.kind -eq 'missing') { 'is missing' } else { "differs from $script:SharedSkillsFolder/$($Issue.skill) ($($Issue.files -join ', '))" }
    "$($Issue.mirror)/$($Issue.skill) $what; run workflow skills sync"
}

# Replaces each mirror that is missing or differs with a copy of the source; the source is never changed.
function Sync-SharedSkills {
    param([Parameter(Mandatory)] $Config, [string] $Root = (Get-RepoRoot))

    $result = Test-SharedSkills -Config $Config -Root $Root
    foreach ($issue in $result.issues) {
        $target = Join-Path $Root "$($issue.mirror)/$($issue.skill)"
        if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
        New-Item -ItemType Directory -Path (Split-Path $target) -Force | Out-Null
        Copy-Item -LiteralPath (Join-Path $Root "$script:SharedSkillsFolder/$($issue.skill)") -Destination $target -Recurse
    }
    $result
}
