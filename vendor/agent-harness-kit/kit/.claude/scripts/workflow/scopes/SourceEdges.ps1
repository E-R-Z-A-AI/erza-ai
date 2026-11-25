# Scope-to-scope edges suggested by the source itself, for stacks and layouts no manifest reader covers: .NET by the
# namespaces each scope declares and the `using` lines elsewhere that name them, JS/TS by relative imports, tsconfig
# `paths` aliases and workspace package names resolved to the scope that owns the target. Suggestions with evidence, never written anywhere: dependsOn stays a person's call.

$script:SourceEdgeBlindSpots = @(
    'global usings and implicit usings (a namespace used through them shows no using line)'
    'fully qualified names in code (Company.Module.Type without a using)'
    'dependency injection, reflection, configuration and convention-based loading'
    'webpack, vite and babel path aliases, and tsconfig baseUrl-only imports (tsconfig `paths` and workspace package names are read)'
    'test-only imports count the same as production ones'
    'other languages: only .NET (.cs) and JS/TS sources are read'
)

. "$PSScriptRoot/PathAliases.ps1"

$script:SourceEdgeExtensions =@{ dotnet = '\.cs$'; js = '\.(ts|tsx|js|jsx|mjs|cjs|mts|cts|vue|svelte)$' }

function Get-SourceEdges {
    param([Parameter(Mandatory)] $Scopes, [Parameter(Mandatory)][string[]] $TrackedFiles, [Parameter(Mandatory)][string] $Root)

    # The deepest owned path wins, as in Resolve-ScopeChain; inlined because it runs once per file and per import.
    $owned = @(foreach ($s in $Scopes) { foreach ($p in $s.paths) { [pscustomobject]@{ path = $p.TrimEnd('/'); id = $s.id; depth = $p.Split('/').Count } } }) | Sort-Object depth -Descending
    $ownerOf = { param([string] $Relative) foreach ($o in $owned) { if ($Relative -eq $o.path -or $Relative.StartsWith($o.path + '/')) { return $o.id } } }
    $rootPrefix = ($Root -replace '\\', '/').TrimEnd('/') + '/'
    $owner = @{}
    foreach ($file in $TrackedFiles) {
        if ($file -notmatch $script:SourceEdgeExtensions.dotnet -and $file -notmatch $script:SourceEdgeExtensions.js) { continue }
        $id = & $ownerOf $file
        if ($id) { $owner[$file] = $id }
    }

    # A namespace declared in two scopes says nothing about which one a using means.
    $declared = @{}
    foreach ($file in @($owner.Keys | Where-Object { $_ -match $script:SourceEdgeExtensions.dotnet })) {
        foreach ($m in [regex]::Matches((Read-TextFile "$Root/$file").TrimStart([char] 0xFEFF), '(?m)^\s*namespace\s+([\w.]+)')) {
            $ns = $m.Groups[1].Value
            if (-not $declared.ContainsKey($ns)) { $declared[$ns] = [System.Collections.Generic.HashSet[string]]::new() }
            [void] $declared[$ns].Add($owner[$file])
        }
    }
    $ambiguous = @($declared.Keys | Where-Object { $declared[$_].Count -gt 1 }).Count

    $aliasConfigs = @(Get-PathAliasConfigs -Root $Root -Files $TrackedFiles)
    $packageDirs = Get-WorkspacePackageDirs -Root $Root -Files $TrackedFiles
    $edges = @{}
    $resolved = @{}
    $note = {
        param([string] $From, [string] $To, [string] $File, [string] $Text, [int] $Index)
        if ($From -eq $To) { return }
        $key = "$From|$To"
        if (-not $edges.ContainsKey($key)) {
            $line = [regex]::Matches($Text.Substring(0, $Index), "`n").Count + 1
            $edges[$key] = [pscustomobject]@{ from = $From; to = $To; refs = 0; example = "${File}:$line" }
        }
        $edges[$key].refs++
    }
    foreach ($file in @($owner.Keys | Sort-Object)) {
        $from = $owner[$file]
        $text = (Read-TextFile "$Root/$file").TrimStart([char] 0xFEFF)
        if ($file -match $script:SourceEdgeExtensions.dotnet) {
            foreach ($m in [regex]::Matches($text, '(?m)^[ \t]*(?:global\s+)?using\s+(?:static\s+)?(?:\w+\s*=\s*)?([\w.]+)\s*;')) {
                $used = $m.Groups[1].Value
                if (-not $resolved.ContainsKey($used)) {
                    # `using static` and aliases may name a type: the longest declared namespace prefix is the one meant.
                    $name = $used
                    while ($name -and -not ($declared.ContainsKey($name) -and $declared[$name].Count -eq 1)) { $name = if ($name.Contains('.')) { $name.Substring(0, $name.LastIndexOf('.')) } else { '' } }
                    $resolved[$used] = if ($name) { @($declared[$name])[0] } else { '' }
                }
                if ($resolved[$used]) { & $note $from $resolved[$used] $file $text $m.Index }
            }
            continue
        }
        $dir = if ($file -match '/') { $file -replace '/[^/]*$', '' } else { '' }
        $aliasConfig = Find-AliasConfig -Configs $aliasConfigs -File $file
        foreach ($m in [regex]::Matches($text, '(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)[''"]([^''"\r\n]+)[''"]')) {
            $spec = $m.Groups[1].Value
            if ($spec -match '^\.{1,2}/') {
                $target = (Get-FullPath $spec "$Root/$dir") -replace '\\', '/'
                if (-not $target.StartsWith($rootPrefix, [StringComparison]::OrdinalIgnoreCase)) { continue }
                $relative = $target.Substring($rootPrefix.Length)
            }
            else {
                $candidates = @(if ($aliasConfig) { Resolve-PathAlias -Config $aliasConfig -Root $Root -Spec $spec })
                $relative = if ($candidates.Count) { $candidates[0] } else { Resolve-WorkspaceImport -PackageDirs $packageDirs -Spec $spec }
                if (-not $relative) { continue }
            }
            $to = & $ownerOf $relative
            if ($to) { & $note $from $to $file $text $m.Index }
        }
    }
    [pscustomobject]@{
        edges     = @($edges.Values | Sort-Object from, to)
        files     = $owner.Count
        ambiguous = $ambiguous
        scopes    = @($owner.Values | Sort-Object -Unique)
    }
}

# Source edges set against what the graph already holds: suggestions no reader or dependsOn has, and dependsOn edges
# between two scopes whose sources were read that no import supports.
function Compare-SourceEdges {
    param([Parameter(Mandatory)] $Source, [Parameter(Mandatory)] $Scopes, $ManifestEdges)
    $declared = @{}
    foreach ($s in $Scopes) { foreach ($d in $s.dependsOn) { $declared["$($s.id)|$d"] = $true } }
    $manifest = @{}
    foreach ($e in @($ManifestEdges)) { $manifest["$($e.from)|$($e.to)"] = $true }
    $found = @{}
    foreach ($e in $Source.edges) { $found["$($e.from)|$($e.to)"] = $true }
    [pscustomobject]@{
        known       = @($Source.edges | ForEach-Object { $k = "$($_.from)|$($_.to)"; if ($declared[$k]) { 'dependsOn' } elseif ($manifest[$k]) { 'manifest' } else { 'not declared' } })
        undeclared  = @($Source.edges | Where-Object { -not $declared["$($_.from)|$($_.to)"] -and -not $manifest["$($_.from)|$($_.to)"] })
        unsupported = @($declared.Keys | Sort-Object | Where-Object { -not $found[$_] } | ForEach-Object { $p = $_ -split '\|'; [pscustomobject]@{ from = $p[0]; to = $p[1] } } |
            Where-Object { $Source.scopes -contains $_.from -and $Source.scopes -contains $_.to })
    }
}

function Format-SourceEdge($Edge) { "$($Edge.from) -> $($Edge.to) ($($Edge.refs) ref$(if ($Edge.refs -ne 1) { 's' }), e.g. $($Edge.example))" }
