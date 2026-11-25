# Go: a required module replaced by a local directory (`replace m => ../x`), or, under go.work, a required module
# that is another `use` member.

function Read-GoModFile([string] $Path) {
    $parsed = [pscustomobject]@{ module = $null; requires = @(); replaces = @{}; uses = @() }
    $block = $null
    foreach ($line in ((Read-TextFile $Path) -split "`r?`n")) {
        $text = ($line -replace '//.*$', '').Trim()
        if (-not $text) { continue }
        if ($text -eq ')') { $block = $null; continue }
        if ($text -match '^(require|replace|use)\s*\($') { $block = $Matches[1]; continue }
        $verb = $block
        if (-not $block -and $text -match '^(module|require|replace|use)\s+(.+)$') { $verb = $Matches[1]; $text = $Matches[2] }
        if ($verb -eq 'module') { $parsed.module = $text.Trim('"') }
        elseif ($verb -eq 'require') { $parsed.requires += ($text -split '\s+')[0].Trim('"') }
        elseif ($verb -eq 'use') { $parsed.uses += $text.Trim('"') }
        elseif ($verb -eq 'replace' -and $text -match '^(\S+)(\s+\S+)?\s*=>\s*(\.\.?(/\S*)?)\s*$') { $parsed.replaces[$Matches[1]] = $Matches[3] }
    }
    $parsed
}

function Read-GoProjects {
    param($Config, [string] $Root, [string[]] $Files)

    $mods = @($Files | Where-Object { $_ -match '(^|/)go\.mod$' })
    $work = "$Root/go.work"
    if ($mods.Count -eq 0 -and -not (Test-Path -LiteralPath $work)) { return $null }

    $byDirectory = @{}
    foreach ($file in $mods) {
        $parsed = Read-GoModFile "$Root/$file"
        $directory = Get-ManifestDirectory $file
        $parsed | Add-Member -NotePropertyName path -NotePropertyValue "$Root/$file"
        $parsed | Add-Member -NotePropertyName directory -NotePropertyValue $directory
        $byDirectory[(Get-FullPath "$Root/$directory").TrimEnd('\', '/')] = $parsed
    }

    $members = @{}
    if (Test-Path -LiteralPath $work) {
        foreach ($use in (Read-GoModFile $work).uses) {
            $directory = Resolve-LocalPath $Root '' $use
            if ($directory -and $byDirectory.ContainsKey($directory) -and $byDirectory[$directory].module) {
                $members[$byDirectory[$directory].module] = $byDirectory[$directory].path
            }
        }
    }

    $records = foreach ($mod in @($byDirectory.Values)) {
        $references = foreach ($required in $mod.requires) {
            if ($mod.replaces.ContainsKey($required)) { Resolve-LocalPath $Root $mod.directory $mod.replaces[$required] }
            elseif ($members.ContainsKey($required)) { $members[$required] }
        }
        [pscustomobject]@{ path = $mod.path; references = @($references) }
    }
    , @($records)
}
