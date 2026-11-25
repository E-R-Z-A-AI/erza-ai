# Import aliases read from the repository's own config: tsconfig/jsconfig `paths` (following a relative `extends`) and
# `references`, and the names of workspace packages. Used by the project graph, the source edges and the drift report;
# nothing here is configured twice. Needs Get-ManifestDirectory and the workspace readers from ProjectGraph.ps1.

$script:AliasConfigPattern = '(^|/)(tsconfig|jsconfig)[^/]*\.json$'
$script:AliasExtensions = @('', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte', '.json', '/index.ts', '/index.tsx', '/index.js', '/index.jsx')

# tsconfig is JSONC: comments and trailing commas are legal there and not in JSON.
function Read-JsonWithComments([string] $Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $null }
    $text = (Read-TextFile $Path).TrimStart([char] 0xFEFF)
    $keep = [System.Text.RegularExpressions.MatchEvaluator] { param($m) if ($m.Value.StartsWith('"')) { $m.Value } else { '' } }
    $text = [regex]::Replace($text, '"(?:[^"\\]|\\.)*"|//[^\r\n]*|/\*.*?\*/', $keep, 'Singleline') -replace ',(\s*[}\]])', '$1'
    try { $text | ConvertFrom-Json } catch { $null }
}

function Resolve-RootRelative([string] $Root, [string] $Directory, [string] $Path) {
    ConvertTo-RelativePath (Get-FullPath $Path "$Root/$Directory")
}

# One record per tracked tsconfig/jsconfig that holds `paths` (its own or inherited) or `references`. `base` is the
# folder the targets resolve from (compilerOptions.baseUrl, else the config's own folder). `isBase` marks a config
# another one extends: its aliases reach the project through that other config, so the graph skips it.
function Get-PathAliasConfigs {
    param([Parameter(Mandatory)][string] $Root, [AllowNull()][AllowEmptyCollection()][string[]] $Files)

    $configs = [System.Collections.Generic.List[object]]::new()
    $extended = @{}
    foreach ($file in @($Files | Where-Object { $_ -match $script:AliasConfigPattern })) {
        $directory = Get-ManifestDirectory $file
        $current = $file
        $found = $null
        $own = $null
        for ($depth = 0; $depth -lt 6 -and $current; $depth++) {
            $json = Read-JsonWithComments "$Root/$current"
            if (-not $json) { break }
            if ($depth -eq 0) { $own = $json }
            $options = $json.compilerOptions
            if ($options -and $options.PSObject.Properties['paths'] -and $options.paths) {
                $at = Get-ManifestDirectory $current
                $found = [pscustomobject]@{ base = $(if ($options.baseUrl) { Resolve-RootRelative $Root $at "$($options.baseUrl)" } else { $at }); paths = $options.paths }
                break
            }
            $parent = if ($json.PSObject.Properties['extends'] -and $json.extends -is [string] -and "$($json.extends)" -match '^\.') { "$($json.extends)" } else { $null }
            if (-not $parent) { break }
            $next = Resolve-RootRelative $Root (Get-ManifestDirectory $current) $parent
            if (-not (Test-Path -LiteralPath "$Root/$next" -PathType Leaf) -and (Test-Path -LiteralPath "$Root/$next.json" -PathType Leaf)) { $next = "$next.json" }
            $extended[$next] = $true
            $current = $next
        }
        $references = @(if ($own -and $own.PSObject.Properties['references']) { foreach ($r in @($own.references)) { if ($r.path) { Resolve-RootRelative $Root $directory "$($r.path)" } } })
        if (-not $found -and $references.Count -eq 0) { continue }
        $configs.Add([pscustomobject]@{ file = $file; directory = $directory; base = $(if ($found) { $found.base } else { $directory }); paths = $(if ($found) { $found.paths } else { $null }); references = $references })
    }
    foreach ($c in $configs) { Add-Member -InputObject $c -NotePropertyName isBase -NotePropertyValue ([bool] $extended[$c.file]) }
    @($configs)
}

# Repo-relative candidates for an alias import under one config, by the longest matching key as TypeScript picks it.
function Resolve-PathAlias {
    param([Parameter(Mandatory)] $Config, [Parameter(Mandatory)][string] $Root, [Parameter(Mandatory)][string] $Spec)

    if (-not $Config.paths) { return @() }
    $best = $null; $bestRest = $null
    foreach ($property in $Config.paths.PSObject.Properties) {
        $key = $property.Name
        if ($key.Contains('*')) {
            $star = $key.IndexOf('*'); $prefix = $key.Substring(0, $star); $suffix = $key.Substring($star + 1)
            if (-not ($Spec.StartsWith($prefix) -and $Spec.EndsWith($suffix) -and $Spec.Length -ge $key.Length - 1)) { continue }
            $rest = $Spec.Substring($prefix.Length, $Spec.Length - $prefix.Length - $suffix.Length)
        }
        elseif ($key -eq $Spec) { $rest = '' }
        else { continue }
        if (-not $best -or $key.Length -gt $best.Name.Length) { $best = $property; $bestRest = $rest }
    }
    if (-not $best) { return @() }
    @(foreach ($target in @($best.Value)) { Resolve-RootRelative $Root $Config.base ("$target".Replace('*', $bestRest)) })
}

# Workspace package name -> the repo-relative folder of its package.json: `@scope/pkg` in an import is a path.
function Get-WorkspacePackageDirs {
    param([Parameter(Mandatory)][string] $Root, [AllowNull()][AllowEmptyCollection()][string[]] $Files)
    $dirs = @{}
    $members = Get-JsWorkspaceMembers -Root $Root -Files $Files
    foreach ($member in $members) { if ($member.json.name) { $dirs["$($member.json.name)"] = $member.directory } }
    $dirs
}

function Resolve-WorkspaceImport {
    param([Parameter(Mandatory)] $PackageDirs, [Parameter(Mandatory)][string] $Spec)
    $name = @($PackageDirs.Keys | Where-Object { $Spec -eq $_ -or $Spec.StartsWith("$_/") } | Sort-Object Length -Descending | Select-Object -First 1)[0]
    if (-not $name) { return $null }
    $rest = $Spec.Substring($name.Length).TrimStart('/')
    ($PackageDirs[$name], $rest | Where-Object { $_ }) -join '/'
}

# The config for a file: the nearest one at or above its folder that holds `paths`.
function Find-AliasConfig {
    param([Parameter(Mandatory)] $Configs, [Parameter(Mandatory)][string] $File)
    @($Configs | Where-Object { $_.paths -and ($_.directory -eq '' -or $File.StartsWith($_.directory + '/')) } | Sort-Object { $_.directory.Length } -Descending | Select-Object -First 1)[0]
}

function Test-ImportTargetExists {
    param([Parameter(Mandatory)][string] $Root, [Parameter(Mandatory)][string] $Relative)
    foreach ($extension in $script:AliasExtensions) { if (Test-Path -LiteralPath "$Root/$Relative$extension") { return $true } }
    $false
}

# A doc token such as `@app/core/auth` or `@scope/pkg/src/x`: the repo-relative paths it means, or nothing when it is no
# alias of this repository (an external package is not ours to check).
function Resolve-AliasToken {
    param([Parameter(Mandatory)][string] $Root, [Parameter(Mandatory)][string] $Token, [Parameter(Mandatory)] $Configs, [Parameter(Mandatory)] $PackageDirs)
    $workspace = Resolve-WorkspaceImport -PackageDirs $PackageDirs -Spec $Token
    if ($workspace) { return @($workspace) }
    @($Configs | Where-Object { $_.paths } | ForEach-Object { Resolve-PathAlias -Config $_ -Root $Root -Spec $Token } | Select-Object -Unique)
}
