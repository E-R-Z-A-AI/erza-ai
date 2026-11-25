# The scope model: who owns which path, what to read there, and which commands check it.
# Loads .agents/harness/scopes.json, expands the derived rules, and answers path -> scope.

$ErrorActionPreference = 'Stop'

function Get-RepoRoot {
    (Resolve-Path (Join-Path $PSScriptRoot '..\..\..\..')).Path -replace '\\', '/'
}

# core or full, as the installer stamped it; a stamp from an earlier kit names none and runs as core.
function Get-HarnessProfile {
    param([string] $RepoRoot = (Get-RepoRoot))
    $stamp = Join-Path $RepoRoot '.claude/harness-kit.version'
    if ((Test-Path -LiteralPath $stamp) -and ([IO.File]::ReadAllText($stamp) -match 'profile=(core|full)')) { return $Matches[1] }
    'core'
}

# Which repo-relative paths are product: scopes.json `productPaths`, a regex; by default everything outside the
# knowledge and harness folders. The completion gate and the commit check's Check: line read it.
$script:DefaultProductPaths = '^(?!\.agents/|\.claude/|\.codex/|\.git/).+'

function Get-ProductPattern {
    param($Config)
    if (-not $Config) { $Config = Import-ScopeConfig }
    if ($Config.PSObject.Properties['productPaths'] -and $Config.productPaths) { "$($Config.productPaths)" } else { $script:DefaultProductPaths }
}

function Assert-FullProfile {
    param([Parameter(Mandatory)][string] $What)
    if ((Get-HarnessProfile) -ne 'full') { throw "${What}: claims and leases are part of the full profile; this repository runs core. Re-install with -Profile full (install.sh --profile=full) to use them." }
}

function ConvertTo-RelativePath {
    param([Parameter(Mandatory)][string] $Path)

    $norm = ($Path -replace '\\', '/').TrimEnd('/')
    $root = (Get-RepoRoot).TrimEnd('/')
    if ($norm.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) {
        $norm = $norm.Substring($root.Length)
    }
    $norm.Trim('/')
}

function Import-ScopeConfig {
    $path = Join-Path (Get-RepoRoot) '.agents/harness/scopes.json'
    if (-not (Test-Path $path)) { throw "Scope config not found: $path" }
    Get-Content -Encoding UTF8 -Raw -LiteralPath $path | ConvertFrom-Json
}

# @($missingProperty) yields a one-element array holding $null, which then reads as a real entry
# everywhere downstream - an absent list must come back empty, not populated with nothing.
function ConvertTo-StringArray {
    param($Value)
    @($Value | Where-Object { $null -ne $_ -and "$_".Trim() })
}

function ConvertTo-Scope {
    param($Source, [string[]] $Paths, [string] $Id, [string] $Title)

    [pscustomobject]@{
        id           = $Id
        title        = $Title
        kind         = $Source.kind
        parent       = $Source.parent
        protected    = [bool] $Source.protected
        paths        = ConvertTo-StringArray $Paths
        context      = ConvertTo-StringArray $Source.context
        verification = ConvertTo-StringArray $Source.verification
        dependsOn    = ConvertTo-StringArray $Source.dependsOn
        entryFiles   = @(ConvertTo-StringArray $Source.entryFiles | ForEach-Object { $_ -replace '\\', '/' })
        docs         = @(ConvertTo-StringArray $Source.docs | ForEach-Object { $_ -replace '\\', '/' })
        derived      = $false
    }
}

# Module scopes come off disk, not out of the config: a new module must not need a config edit
# before the router can see it - that drift is what this system exists to prevent.
function Expand-DerivedScopes {
    param([Parameter(Mandatory)] $Config)

    $root = Get-RepoRoot
    $result = @()
    foreach ($rule in @($Config.derived)) {
        # Sorted: the order feeds the index digest, and Linux lists directories unsorted.
        $matched = Get-ChildItem -Path (Join-Path $root $rule.pathGlob) -Directory -ErrorAction SilentlyContinue | Sort-Object Name
        foreach ($dir in $matched) {
            $name = $dir.Name
            $id = $name.ToLowerInvariant()
            $scope = ConvertTo-Scope -Source $rule -Id $id -Paths @((ConvertTo-RelativePath $dir.FullName)) -Title ($rule.titleFormat -replace '\{name\}', $name)
            $scope.context = @($rule.context | ForEach-Object { $_ -replace '\{id\}', $id })
            $scope.derived = $true
            $result += $scope
        }
    }
    $result
}

function Get-Scopes {
    param($Config)

    if (-not $Config) { $Config = Import-ScopeConfig }
    $explicit = foreach ($scope in @($Config.scopes)) {
        ConvertTo-Scope -Source $scope -Id $scope.id -Paths @($scope.paths) -Title $scope.title
    }
    @($explicit) + @(Expand-DerivedScopes -Config $Config)
}

function Test-PathOwnedBy {
    param([string] $Path, [string] $Owned)
    $Path -eq $Owned -or $Path.StartsWith($Owned.TrimEnd('/') + '/')
}

function Test-ScopesRelated {
    param($ById, [string] $Left, [string] $Right)

    $ancestors = {
        param([string] $Id)
        $seen = @{}
        $current = $Id
        while ($current -and -not $seen.ContainsKey($current)) {
            $seen[$current] = $true
            $current = $ById[$current].parent
        }
        $seen
    }
    (& $ancestors $Right).ContainsKey($Left) -or (& $ancestors $Left).ContainsKey($Right)
}

function Resolve-ScopeChain {
    param([Parameter(Mandatory)][string] $Path, $Scopes)

    # An empty scope list binds as null; a repo before /harness-init owns nothing yet.
    if (-not $Scopes -or @($Scopes).Count -eq 0) { return @() }
    $relative = ConvertTo-RelativePath $Path
    $best = $null
    $bestDepth = -1
    foreach ($scope in $Scopes) {
        foreach ($owned in $scope.paths) {
            $depth = $owned.Split('/').Count
            if ((Test-PathOwnedBy -Path $relative -Owned $owned) -and $depth -gt $bestDepth) {
                $best = $scope
                $bestDepth = $depth
            }
        }
    }
    if (-not $best) { return @() }

    $byId = @{}
    foreach ($scope in $Scopes) { $byId[$scope.id] = $scope }
    $chain = [System.Collections.Generic.List[object]]::new()
    $current = $best
    while ($current -and -not $chain.Contains($current)) {
        $chain.Insert(0, $current)
        $current = if ($current.parent) { $byId[$current.parent] } else { $null }
    }
    $chain
}

function Test-ScopeModel {
    param($Config, $Scopes)

    if (-not $Config) { $Config = Import-ScopeConfig }
    if (-not $Scopes) { $Scopes = Get-Scopes -Config $Config }

    $root = Get-RepoRoot
    $errors = [System.Collections.Generic.List[string]]::new()
    $warnings = [System.Collections.Generic.List[string]]::new()

    $byId = @{}
    foreach ($scope in $Scopes) {
        if ($byId.ContainsKey($scope.id)) { $errors.Add("Duplicate scope id: $($scope.id)") }
        $byId[$scope.id] = $scope
    }

    $commandNames = @($Config.commands.PSObject.Properties.Name)
    $owners = @{}
    foreach ($scope in $Scopes) {
        if ($scope.paths.Count -eq 0) { $errors.Add("$($scope.id): owns no path") }
        foreach ($owned in $scope.paths) {
            if ($owned -match '^([a-zA-Z]:|/)' -or $owned -match '\.\.') {
                $errors.Add("$($scope.id): scope paths must be repo-relative: $owned")
            }
            if (-not (Test-Path -LiteralPath (Join-Path $root $owned))) {
                $errors.Add("$($scope.id): owned path does not exist: $owned")
            }
            if ($owners.ContainsKey($owned)) {
                $errors.Add("Path owned twice: $owned ($($owners[$owned]), $($scope.id))")
            }
            $owners[$owned] = $scope.id
        }
        foreach ($reference in $scope.context) {
            if (-not (Test-Path (Join-Path $root $reference))) {
                $errors.Add("$($scope.id): context file is missing: $reference")
            }
        }
        if ($scope.parent -and -not $byId.ContainsKey($scope.parent)) {
            $errors.Add("$($scope.id): unknown parent $($scope.parent)")
        }
        foreach ($dependency in $scope.dependsOn) {
            if ($dependency -eq $scope.id) { $errors.Add("$($scope.id): depends on itself") }
            elseif (-not $byId.ContainsKey($dependency)) { $errors.Add("$($scope.id): unknown dependency $dependency") }
        }
        foreach ($entry in $scope.entryFiles) {
            if ($entry -match '^([a-zA-Z]:|/)' -or $entry -match '\.\.') {
                $errors.Add("$($scope.id): entry files must be repo-relative: $entry")
            }
            elseif (-not (Test-Path -LiteralPath (Join-Path $root $entry) -PathType Leaf)) {
                $errors.Add("$($scope.id): entry file does not exist: $entry")
            }
        }
        foreach ($name in $scope.verification) {
            if ($commandNames -notcontains $name) {
                $errors.Add("$($scope.id): unknown verification command $name")
            }
        }
        # A scope with no command is a scope whose change nothing proves - say so, never report green.
        if ($scope.verification.Count -eq 0) {
            $warnings.Add("$($scope.id): declares no verification command - no check runs for a change here")
        }
    }
    # A restore or install step CI runs on its own is defined and then left out: the first verify in a fresh worktree fails.
    $named = @($Scopes | ForEach-Object { $_.verification })
    foreach ($name in $commandNames) {
        if ($named -notcontains $name) {
            $warnings.Add("command ${name}: no scope's verification names it, so verify never runs it - list it first on the scopes whose later commands need it (a restore or install step), or remove it")
        }
    }

    foreach ($scope in $Scopes) {
        $seen = @{}
        $current = $scope.id
        while ($current) {
            if ($seen.ContainsKey($current)) { $errors.Add("Scope hierarchy cycle at $current"); break }
            $seen[$current] = $true
            $current = $byId[$current].parent
        }
    }

    # Nested ownership is legal only between related scopes; otherwise the longest-match winner
    # silently swallows the other scope's paths.
    $pairs = @($owners.GetEnumerator() | Sort-Object Key)
    for ($i = 0; $i -lt $pairs.Count; $i++) {
        for ($j = $i + 1; $j -lt $pairs.Count; $j++) {
            $left = $pairs[$i]
            $right = $pairs[$j]
            $nested = (Test-PathOwnedBy -Path $left.Key -Owned $right.Key) -or (Test-PathOwnedBy -Path $right.Key -Owned $left.Key)
            if ($nested -and -not (Test-ScopesRelated -ById $byId -Left $left.Value -Right $right.Value)) {
                $errors.Add("Nested paths need parent/child scopes: $($left.Value) ($($left.Key)) vs $($right.Value) ($($right.Key))")
            }
        }
    }

    $code = @($Scopes | Where-Object { -not $_.derived -and $_.kind -notin 'docs', 'doc' })
    $bare = @($code | Where-Object { $_.entryFiles.Count -eq 0 })
    if ($code.Count -gt 1 -and $bare.Count -gt 0) {
        $warnings.Add("scopes with no entryFiles: $((@($bare.id) | Select-Object -First 5) -join ', ')$(if ($bare.Count -gt 5) { ', ...' }) - name 1-5 files where an agent starts reading each area")
    }

    if ($Scopes.Count -eq 0) { $warnings.Add('No scopes are configured - routing and impact inspect nothing') }

    [pscustomobject]@{
        errors   = @($errors | Sort-Object -Unique)
        warnings = @($warnings | Sort-Object -Unique)
    }
}
