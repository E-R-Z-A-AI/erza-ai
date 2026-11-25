# Dart/Flutter: a `path:` dependency, or, in a pub workspace, a dependency naming a member. A `path:` under `git:` is a
# folder of that remote repository, not a local one, so only a path directly under the dependency counts.

function Read-Pubspec([string] $Path) {
    $parsed = [pscustomobject]@{ name = $null; workspace = @(); dependencies = [ordered]@{} }
    $section = $null
    $depIndent = -1
    $childIndent = -1
    $dependency = $null
    foreach ($line in ((Read-TextFile $Path) -split "`r?`n")) {
        if ($line -match '^\s*(#|$)') { continue }
        $text = $line -replace '\s+#.*$', ''
        $indent = $text.Length - $text.TrimStart().Length
        if ($section -eq 'workspace' -and $text -match '^\s*-\s*(.+)$') { $parsed.workspace += $Matches[1].Trim().Trim('"', "'"); continue }
        if ($indent -eq 0) {
            $section = $null
            $dependency = $null
            if ($text -match '^name:\s*(\S+)') { $parsed.name = $Matches[1].Trim('"', "'") }
            elseif ($text -match '^(dependencies|dev_dependencies|workspace):\s*$') { $section = $Matches[1]; $depIndent = -1 }
            continue
        }
        if (-not $section -or $section -eq 'workspace') { continue }
        if ($depIndent -lt 0) { $depIndent = $indent }
        if ($indent -eq $depIndent -and $text -match '^\s*([A-Za-z0-9_]+):\s*(.*)$') {
            $dependency = $Matches[1]
            $parsed.dependencies[$dependency] = $null
            if ($Matches[2] -match '^\{.*\bpath:\s*([^,}\s]+)') { $parsed.dependencies[$dependency] = $Matches[1].Trim('"', "'") }
            $childIndent = -1
        }
        elseif ($indent -gt $depIndent -and $dependency) {
            if ($childIndent -lt 0) { $childIndent = $indent }
            if ($indent -eq $childIndent -and $text -match '^\s*path:\s*(.+)$') { $parsed.dependencies[$dependency] = $Matches[1].Trim().Trim('"', "'") }
        }
    }
    $parsed
}

function Read-DartProjects {
    param($Config, [string] $Root, [string[]] $Files)

    $manifests = @($Files | Where-Object { $_ -match '(^|/)pubspec\.yaml$' })
    if ($manifests.Count -eq 0) { return $null }

    $pubspecs = foreach ($file in $manifests) {
        $parsed = Read-Pubspec "$Root/$file"
        $parsed | Add-Member -NotePropertyName path -NotePropertyValue "$Root/$file"
        $parsed | Add-Member -NotePropertyName directory -NotePropertyValue (Get-ManifestDirectory $file)
        $parsed
    }

    $members = @{}
    foreach ($workspace in @($pubspecs | Where-Object { $_.workspace.Count })) {
        $prefix = if ($workspace.directory) { "$($workspace.directory)/" } else { '' }
        $patterns = @($workspace.workspace | ForEach-Object { ConvertTo-GlobRegex "$prefix$_" })
        foreach ($pubspec in @($pubspecs)) {
            if ($pubspec.name -and @($patterns | Where-Object { $pubspec.directory -match $_ }).Count) { $members[$pubspec.name] = $pubspec.path }
        }
    }

    $records = foreach ($pubspec in @($pubspecs)) {
        $references = foreach ($name in $pubspec.dependencies.Keys) {
            $path = $pubspec.dependencies[$name]
            if ($path) { Resolve-LocalPath $Root $pubspec.directory $path }
            elseif ($members.ContainsKey($name) -and $members.ContainsValue($pubspec.path)) { $members[$name] }
        }
        [pscustomobject]@{ path = $pubspec.path; references = @($references) }
    }
    , @($records)
}
