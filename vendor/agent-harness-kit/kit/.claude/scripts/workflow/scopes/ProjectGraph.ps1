# Dependency edges read off each build's own manifests rather than restated in config: a manifest is the only honest
# record of "A breaks when B changes"; a hand-kept list is wrong the first time somebody adds a reference.

$ErrorActionPreference = 'Stop'

. "$PSScriptRoot/ScopeModel.ps1"
. "$PSScriptRoot/PathAliases.ps1"
. "$PSScriptRoot/readers/DotNet.ps1"
. "$PSScriptRoot/readers/JsWorkspace.ps1"
. "$PSScriptRoot/readers/Toml.ps1"
. "$PSScriptRoot/readers/Cargo.ps1"
. "$PSScriptRoot/readers/Go.ps1"
. "$PSScriptRoot/readers/Python.ps1"
. "$PSScriptRoot/readers/Dart.ps1"
. "$PSScriptRoot/readers/TsPaths.ps1"

# One entry per ecosystem. A reader returns $null when its manifests are absent, otherwise one record per project:
# path (the manifest) and references (full paths of what it depends on). `projectGraph.off` names readers to skip.
$script:DependencyReaders = [ordered]@{
    dotnet  = 'Read-DotNetProjects'
    js      = 'Read-JsWorkspaceProjects'
    cargo   = 'Read-CargoProjects'
    go      = 'Read-GoProjects'
    python  = 'Read-PythonProjects'
    dart    = 'Read-DartProjects'
    tspaths = 'Read-TsPathProjects'
}

function Get-TrackedFiles {
    $root = Get-RepoRoot
    # quotepath off: without it a non-ASCII filename comes back wrapped in quotes and escapes, and
    # every such path lands in the blind-spot bucket for a directory named `"`.
    # git writes UTF-8; without this the console code page decodes an Arabic name into bytes that match no scope path.
    $encoding = [Console]::OutputEncoding
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    try { $output = Invoke-Native { & git -C $root -c core.quotepath=off ls-files 2>&1 } } finally { [Console]::OutputEncoding = $encoding }
    if ($LASTEXITCODE -ne 0) { return @() }
    @($output | ForEach-Object { "$_".Trim() -replace '\\', '/' } | Where-Object { $_ })
}

# Workspace globs: `*` stays inside one folder, `**` crosses any number of them.
function ConvertTo-GlobRegex([string] $Glob) {
    $clean = ($Glob.Trim() -replace '\\', '/' -replace '^\./', '').TrimEnd('/')
    $pattern = [regex]::Escape($clean) -replace '\\\*\\\*/', '(.*/)?' -replace '/\\\*\\\*$', '(/.*)?' -replace '\\\*\\\*', '.*' -replace '\\\*', '[^/]*' -replace '\\\?', '[^/]'
    "^$pattern$"
}

function Get-ManifestDirectory([string] $RelativePath) {
    if ($RelativePath -notmatch '/') { return '' }
    $RelativePath -replace '/[^/]*$', ''
}

function Resolve-LocalPath([string] $Root, [string] $Directory, [string] $Path) {
    if (-not $Path) { return $null }
    $full = Get-FullPath $Path "$Root/$Directory"
    if (Test-Path -LiteralPath $full) { $full.TrimEnd('\', '/') }
}

# The nearest manifest at or above $Directory for which $Test holds, as a key into $ByDirectory.
function Find-NearestManifest {
    param($ByDirectory, [string] $Directory, [scriptblock] $Test)

    $current = $Directory
    while ($true) {
        if ($ByDirectory.ContainsKey($current) -and (& $Test $ByDirectory[$current])) { return $ByDirectory[$current] }
        if (-not $current) { return $null }
        $current = Get-ManifestDirectory $current
    }
}

# Edges are scope-to-scope: "assets depends on brandbrain". References inside one scope are dropped, and a project no
# scope owns, on either end of a reference, is a blind spot the doctor reports, not an edge.
function Get-ProjectEdges {
    param($Config, $Scopes)

    if (-not $Config) { $Config = Import-ScopeConfig }
    if (-not $Scopes) { $Scopes = Get-Scopes -Config $Config }

    $root = Get-RepoRoot
    $files = Get-TrackedFiles
    $off = @()
    if ($Config.projectGraph) { $off = ConvertTo-StringArray $Config.projectGraph.off }
    $edges = @{}
    $unowned = [System.Collections.Generic.List[string]]::new()
    $readers = [System.Collections.Generic.List[object]]::new()

    foreach ($name in $script:DependencyReaders.Keys) {
        if ($off -contains $name) { continue }
        $projects = & $script:DependencyReaders[$name] -Config $Config -Root $root -Files $files
        if ($null -eq $projects) { continue }
        $found = @{}
        $seen = @{}
        foreach ($project in @($projects)) {
            $ownerChain = Resolve-ScopeChain -Path $project.path -Scopes $Scopes
            $references = @($project.references | Where-Object { $_ })
            if ($ownerChain.Count -eq 0) {
                if ($references.Count -gt 0) { $unowned.Add((ConvertTo-RelativePath $project.path)) }
                continue
            }
            $owner = $ownerChain[-1].id
            $seen[$owner] = $true
            foreach ($reference in $references) {
                $targetChain = Resolve-ScopeChain -Path $reference -Scopes $Scopes
                if ($targetChain.Count -eq 0) { $unowned.Add((ConvertTo-RelativePath $reference)); continue }
                $target = $targetChain[-1].id
                if ($target -eq $owner) { continue }
                $found["$owner|$target"] = $true
                $edges["$owner|$target"] = $true
            }
        }
        $readers.Add([pscustomobject]@{ name = $name; projects = @($projects).Count; edges = $found.Count; scopes = @($seen.Keys | Sort-Object) })
    }

    [pscustomobject]@{
        edges           = @($edges.Keys | Sort-Object | ForEach-Object {
                $parts = $_ -split '\|'
                [pscustomobject]@{ from = $parts[0]; to = $parts[1] }
            })
        unownedProjects = @($unowned | Sort-Object -Unique)
        readers         = @($readers)
    }
}

# from -> to means "from depends on to", so the consumers of a changed scope are the reverse edges.
function Get-DependencyMap {
    param($Scopes, $ProjectEdges)

    $map = @{}
    foreach ($scope in $Scopes) {
        $map[$scope.id] = [System.Collections.Generic.HashSet[string]]::new()
        foreach ($dependency in $scope.dependsOn) { [void] $map[$scope.id].Add($dependency) }
    }
    foreach ($edge in @($ProjectEdges)) {
        if ($map.ContainsKey($edge.from)) { [void] $map[$edge.from].Add($edge.to) }
    }
    $map
}
