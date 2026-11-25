# Just enough TOML for dependency tables, one line at a time: each table header, and each key with the table it sits in.
# shortcut: a value spanning lines (a multi-line array) yields only its first line; dependency tables put one per line.

function Remove-TomlComment([string] $Line) {
    $Line -replace '^((?:[^"''#]|"[^"]*"|''[^'']*'')*)#.*$', '$1'
}

function Get-TomlEntries([string] $Path) {
    $table = ''
    foreach ($line in ((Read-TextFile $Path) -split "`r?`n")) {
        $text = Remove-TomlComment $line
        if ($text -match '^\s*\[\[?\s*([^\[\]]+?)\s*\]\]?\s*$') {
            $table = $Matches[1] -replace '\s', ''
            [pscustomobject]@{ table = $table; key = $null; value = $null }
            continue
        }
        if ($text -match '^\s*([A-Za-z0-9_\-."'']+?)\s*=\s*(.+?)\s*$') {
            [pscustomobject]@{ table = $table; key = ($Matches[1] -replace '["'']', ''); value = $Matches[2] }
        }
    }
}

function Get-TomlString([string] $Value) {
    if ($Value -match '^\s*["'']([^"'']*)["'']') { $Matches[1] }
}

# Each dependency declared in a table matching $TablePattern (`[deps] x = {...}`, `x.path = ...`, `[deps.x]`), with
# its local `path` and whether it says `workspace = true`.
function Get-TomlDependencies {
    param($Entries, [string] $TablePattern)

    $found = [ordered]@{}
    foreach ($entry in @($Entries)) {
        if (-not $entry.key) { continue }
        $table = $entry.table
        $name = $null
        $attribute = $null
        if ($table -match $TablePattern) {
            $parts = $entry.key -split '\.', 2
            $name = $parts[0]
            if ($parts.Count -gt 1) { $attribute = $parts[1] }
        }
        elseif ($table -match '^(.+)\.([^.]+)$') {
            $base = $Matches[1]
            $named = $Matches[2]
            if ($base -match $TablePattern) { $table = $base; $name = $named; $attribute = $entry.key }
        }
        if (-not $name) { continue }

        $id = "$table|$name"
        if (-not $found.Contains($id)) { $found[$id] = [pscustomobject]@{ table = $table; name = $name; path = $null; workspace = $false } }
        $dependency = $found[$id]
        if (-not $attribute -and $entry.value.StartsWith('{')) {
            if ($entry.value -match '\bpath\s*=\s*(["''][^"'']*["''])') { $dependency.path = Get-TomlString $Matches[1] }
            if ($entry.value -match '\bworkspace\s*=\s*true\b') { $dependency.workspace = $true }
        }
        elseif ($attribute -eq 'path') { $dependency.path = Get-TomlString $entry.value }
        elseif ($attribute -eq 'workspace' -and $entry.value -eq 'true') { $dependency.workspace = $true }
    }
    @($found.Values)
}
