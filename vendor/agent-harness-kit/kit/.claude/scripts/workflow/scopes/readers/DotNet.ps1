# .NET: <ProjectReference> in the project files `projectGraph.csprojGlobs` names, read only when `projectGraph.enabled`.

# PowerShell wildcards do not cross directory separators, so `src/**/*.csproj` would quietly match
# one level only - and miss every module, which sits three deep.
function Get-FilesByGlob {
    param([Parameter(Mandatory)][string] $Root, [Parameter(Mandatory)][string] $Glob)

    if ($Glob -match '^(?<base>.*?)\*\*/(?<leaf>.+)$') {
        $base = Join-Path $Root $Matches['base']
        if (-not (Test-Path $base)) { return @() }
        return Get-ChildItem -Path $base -Filter $Matches['leaf'] -File -Recurse -ErrorAction SilentlyContinue
    }
    Get-ChildItem -Path (Join-Path $Root $Glob) -File -ErrorAction SilentlyContinue
}

function Get-ProjectReferences {
    param([Parameter(Mandatory)][string] $ProjectPath)

    $text = Get-Content -Encoding UTF8 -Raw -LiteralPath $ProjectPath
    $directory = Split-Path -Parent $ProjectPath
    foreach ($match in [regex]::Matches($text, '<ProjectReference[^>]*Include\s*=\s*"([^"]+)"')) {
        $include = $match.Groups[1].Value -replace '\\', '/'
        $resolved = [System.IO.Path]::GetFullPath((Join-Path $directory $include))
        if (Test-Path -LiteralPath $resolved) { $resolved }
    }
}

function Read-DotNetProjects {
    param($Config, [string] $Root, [string[]] $Files)

    if (-not $Config.projectGraph -or -not $Config.projectGraph.enabled) { return $null }
    $records = foreach ($glob in (ConvertTo-StringArray $Config.projectGraph.csprojGlobs)) {
        foreach ($project in (Get-FilesByGlob -Root $Root -Glob $glob)) {
            [pscustomobject]@{ path = $project.FullName; references = @(Get-ProjectReferences -ProjectPath $project.FullName) }
        }
    }
    , @($records)
}
