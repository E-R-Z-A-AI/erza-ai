# JS/TS workspaces (pnpm, npm, yarn, bun): an edge where a member's manifest names another member, whatever the spec.

function Read-JsonFile([string] $Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return $null }
    try { Read-TextFile $Path | ConvertFrom-Json } catch { $null }
}

# The `packages:` list of pnpm-workspace.yaml, block or flow style; the rest of the file is not ours to read.
function Get-PnpmWorkspaceGlobs([string] $Path) {
    $globs = @()
    $inPackages = $false
    foreach ($line in ((Read-TextFile $Path) -split "`r?`n")) {
        if ($line -match '^\s*(#|$)') { continue }
        $text = $line -replace '\s+#.*$', ''
        if ($text -match '^packages\s*:\s*(.*)$') {
            $inline = $Matches[1].Trim()
            $inPackages = -not $inline
            if ($inline.StartsWith('[')) { $globs += $inline.Trim('[', ']') -split ',' }
            continue
        }
        if ($text -match '^\S') { $inPackages = $false; continue }
        if ($inPackages -and $text -match '^\s*-\s*(.+)$') { $globs += $Matches[1] }
    }
    @($globs | ForEach-Object { $_.Trim().Trim('"', "'").Trim() } | Where-Object { $_ })
}

function Get-JsWorkspaceGlobs([string] $Root) {
    $pnpm = "$Root/pnpm-workspace.yaml"
    if (Test-Path -LiteralPath $pnpm) { return , @(Get-PnpmWorkspaceGlobs $pnpm) }
    $manifest = Read-JsonFile "$Root/package.json"
    if (-not $manifest -or -not $manifest.PSObject.Properties['workspaces']) { return $null }
    $workspaces = $manifest.workspaces
    # yarn classic also accepts { "packages": [...] }.
    if ($workspaces -is [pscustomobject] -and $workspaces.PSObject.Properties['packages']) { $workspaces = $workspaces.packages }
    , @(ConvertTo-StringArray $workspaces)
}

# The package.json files the workspace globs include, parsed: one record each with its repo-relative file and folder.
function Get-JsWorkspaceMembers {
    param([string] $Root, [string[]] $Files)

    $globs = Get-JsWorkspaceGlobs -Root $Root
    if ($null -eq $globs) { return $null }
    $include = @($globs | Where-Object { -not $_.StartsWith('!') } | ForEach-Object { ConvertTo-GlobRegex $_ })
    $exclude = @($globs | Where-Object { $_.StartsWith('!') } | ForEach-Object { ConvertTo-GlobRegex $_.Substring(1) })
    $members = foreach ($file in $Files) {
        if ($file -notmatch '/package\.json$') { continue }
        $directory = Get-ManifestDirectory $file
        if (-not @($include | Where-Object { $directory -match $_ }).Count) { continue }
        if (@($exclude | Where-Object { $directory -match $_ }).Count) { continue }
        $json = Read-JsonFile "$Root/$file"
        if (-not $json) { continue }
        [pscustomobject]@{ file = $file; directory = $directory; json = $json }
    }
    , @($members)
}

function Read-JsWorkspaceProjects {
    param($Config, [string] $Root, [string[]] $Files)

    $found = Get-JsWorkspaceMembers -Root $Root -Files $Files
    if ($null -eq $found) { return $null }
    $names = @{}
    foreach ($member in @($found)) { if ($member.json.name) { $names[[string] $member.json.name] = "$Root/$($member.file)" } }

    $records = foreach ($member in @($found)) {
        $references = foreach ($field in 'dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies') {
            $block = $member.json.$field
            if (-not $block) { continue }
            foreach ($name in $block.PSObject.Properties.Name) {
                if ($names.ContainsKey($name)) { $names[$name] }
            }
        }
        [pscustomobject]@{ path = "$Root/$($member.file)"; references = @($references) }
    }
    , @($records)
}
