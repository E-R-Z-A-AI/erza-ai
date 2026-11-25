# Python: Poetry `path =` dependencies, and uv sources (`path` or `workspace = true`, the project's own or the workspace
# root's, which apply to every member) for names the project actually lists among its dependencies.

function ConvertTo-PythonName([string] $Name) { ($Name.Trim() -replace '[-_.]+', '-').ToLowerInvariant() }

# Names in [project] dependencies, [project.optional-dependencies] and [dependency-groups], arrays that span lines.
function Get-PythonDependencyNames([string] $Path) {
    $names = @{}
    $table = ''
    $inArray = $false
    foreach ($line in ((Read-TextFile $Path) -split "`r?`n")) {
        $text = Remove-TomlComment $line
        if (-not $inArray -and $text -match '^\s*\[\s*([^\[\]]+?)\s*\]\s*$') { $table = $Matches[1]; continue }
        if (-not $inArray) {
            $listed = ($table -eq 'project' -and $text -match '^\s*dependencies\s*=\s*\[(.*)$') -or
                ($table -in 'project.optional-dependencies', 'dependency-groups' -and $text -match '^\s*[^=]+=\s*\[(.*)$')
            if (-not $listed) { continue }
            $text = $Matches[1]
            $inArray = $true
        }
        $text = $text -replace '\{[^}]*\}', ''
        foreach ($match in [regex]::Matches($text, '"([^"]*)"|''([^'']*)''')) {
            $value = $match.Groups[1].Value + $match.Groups[2].Value
            if ($value -match '^\s*([A-Za-z0-9][A-Za-z0-9._-]*)') { $names[(ConvertTo-PythonName $Matches[1])] = $true }
        }
        if (($text -replace '"[^"]*"|''[^'']*''', '') -match '\]') { $inArray = $false }
    }
    $names
}

function Read-PythonProjects {
    param($Config, [string] $Root, [string[]] $Files)

    $manifests = @($Files | Where-Object { $_ -match '(^|/)pyproject\.toml$' })
    if ($manifests.Count -eq 0) { return $null }

    $byDirectory = @{}
    $byName = @{}
    foreach ($file in $manifests) {
        $entries = @(Get-TomlEntries "$Root/$file")
        $name = @($entries | Where-Object { $_.table -in 'project', 'tool.poetry' -and $_.key -eq 'name' } | ForEach-Object { Get-TomlString $_.value })[0]
        $manifest = [pscustomobject]@{
            path        = "$Root/$file"
            directory   = Get-ManifestDirectory $file
            isProject   = [bool] $name
            isWorkspace = @($entries | Where-Object { $_.table -like 'tool.uv.workspace*' }).Count -gt 0
            poetry      = Get-TomlDependencies -Entries $entries -TablePattern '^tool\.poetry\.(group\.[^.]+\.)?(dev-)?dependencies$'
            sources     = Get-TomlDependencies -Entries $entries -TablePattern '^tool\.uv\.sources$'
            listed      = Get-PythonDependencyNames "$Root/$file"
        }
        $byDirectory[$manifest.directory] = $manifest
        if ($name) { $byName[(ConvertTo-PythonName $name)] = $manifest.path }
    }

    $records = foreach ($manifest in @($byDirectory.Values | Where-Object { $_.isProject })) {
        $workspace = Find-NearestManifest -ByDirectory $byDirectory -Directory $manifest.directory -Test { param($m) $m.isWorkspace }
        $references = @(foreach ($dependency in $manifest.poetry) { Resolve-LocalPath $Root $manifest.directory $dependency.path })
        foreach ($listed in $manifest.listed.Keys) {
            $source = @($manifest.sources | Where-Object { (ConvertTo-PythonName $_.name) -eq $listed })[0]
            $base = $manifest.directory
            if (-not $source -and $workspace) {
                $source = @($workspace.sources | Where-Object { (ConvertTo-PythonName $_.name) -eq $listed })[0]
                $base = $workspace.directory
            }
            if (-not $source) { continue }
            if ($source.path) { $references += Resolve-LocalPath $Root $base $source.path }
            elseif ($source.workspace -and $byName.ContainsKey($listed)) { $references += $byName[$listed] }
        }
        [pscustomobject]@{ path = $manifest.path; references = @($references) }
    }
    , @($records)
}
