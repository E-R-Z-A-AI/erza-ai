# One file per work stream under .agents/handoff/, so parallel committers never edit the same file.
# A closed stream is deleted; git keeps its history.

$script:HandoffStatuses = @('open', 'waiting-owner', 'blocked')
$script:HandoffRequired = @('status', 'owner', 'paths', 'next', 'updated')

function Get-HandoffDirectory {
    Join-Path (Get-RepositoryRoot) '.agents\handoff'
}

function ConvertFrom-HandoffEntry {
    param([Parameter(Mandatory)][System.IO.FileInfo] $File)

    $text = Get-Content -Encoding UTF8 -Raw -LiteralPath $File.FullName
    $match = [regex]::Match($text, '(?s)^---\r?\n(.*?)\r?\n---\r?\n?(.*)$')
    $fields = @{}
    $body = $text
    if ($match.Success) {
        $body = $match.Groups[2].Value
        foreach ($line in ($match.Groups[1].Value -split '\r?\n')) {
            if ($line -match '^([a-z_]+):\s*(.*)$') { $fields[$Matches[1]] = $Matches[2].Trim() }
        }
    }
    $paths = @()
    if ($fields.paths) { $paths = @($fields.paths.Trim('[', ']') -split ',' | ForEach-Object { $_.Trim().Trim('"', "'") } | Where-Object { $_ }) }

    [pscustomobject]@{
        id         = $File.BaseName
        path       = ".agents/handoff/$($File.Name)"
        status     = $fields.status
        owner      = $fields.owner
        paths      = $paths
        next       = $fields.next
        updated    = $fields.updated
        fields     = $fields
        body       = $body.Trim()
        lines      = @($text -split '\r?\n').Count
        characters = $text.Length
        global     = $paths -contains '*'
    }
}

function Get-HandoffEntries {
    $dir = Get-HandoffDirectory
    if (-not (Test-Path -LiteralPath $dir)) { return @() }
    Get-ChildItem -LiteralPath $dir -Filter '*.md' -File |
        Where-Object { $_.Name -ne 'README.md' } |
        Sort-Object Name |
        ForEach-Object { ConvertFrom-HandoffEntry -File $_ }
}

# shortcut: overlap compares the literal prefix before the first wildcard; upgrade to real glob matching if two
# streams with different patterns under one directory start being reported as overlapping.
function Test-HandoffOverlap {
    param([Parameter(Mandatory)] $Entry, [string[]] $Paths)

    if ($Entry.global) { return $true }
    foreach ($given in $Paths) {
        $p = ($given -replace '\\', '/').TrimStart('./')
        foreach ($glob in $Entry.paths) {
            $prefix = ($glob -split '\*', 2)[0]
            if ($p.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -or
                $prefix.StartsWith($p, [StringComparison]::OrdinalIgnoreCase)) { return $true }
        }
    }
    $false
}

function Get-RelevantHandoffEntries {
    param([string[]] $Paths)
    @(Get-HandoffEntries | Where-Object { $_.status -eq 'waiting-owner' -or (Test-HandoffOverlap -Entry $_ -Paths $Paths) })
}

function Test-HandoffEntryStale {
    param([Parameter(Mandatory)] $Entry, [Parameter(Mandatory)] $Config)
    $date = [datetime]::MinValue
    if (-not [datetime]::TryParse($Entry.updated, [ref]$date)) { return $false }
    ((Get-Date) - $date).TotalDays -gt $Config.handoffStaleDays
}

function Show-Handoff {
    param([string[]] $Paths)

    $config = Import-ContextConfig
    $entries = if ($Paths) { Get-RelevantHandoffEntries -Paths $Paths } else { @(Get-HandoffEntries) }
    if ($entries.Count -eq 0) { Write-Host 'No open handoff entries.'; return }

    foreach ($e in $entries) {
        $stale = if (Test-HandoffEntryStale -Entry $e -Config $config) { '  [STALE]' } else { '' }
        Write-Host ("{0,-14} {1,-34} {2}{3}" -f $e.status, $e.id, $e.next, $stale)
    }
    # Bodies only for a path-scoped call: the index view stays one line per stream however many there are.
    if ($Paths) {
        foreach ($e in $entries) {
            Write-Host ''
            $by = if ($e.fields.agent) { ", last written by $($e.fields.agent)" } else { '' }
            Write-Host "## $($e.id)  ($($e.path), owner $($e.owner)$by, updated $($e.updated))" -ForegroundColor Cyan
            Write-Host $e.body
        }
    }
}

function Test-HandoffEntries {
    $config = Import-ContextConfig
    $errors = [System.Collections.Generic.List[string]]::new()
    foreach ($e in Get-HandoffEntries) {
        foreach ($field in $script:HandoffRequired) {
            if (-not $e.fields[$field]) { $errors.Add("$($e.path): missing '$field'") }
        }
        if ($e.status -and $e.status -notin $script:HandoffStatuses) {
            $errors.Add("$($e.path): status '$($e.status)' is not one of $($script:HandoffStatuses -join ', '); a finished stream is deleted")
        }
        $updated = [datetime]::MinValue
        if ($e.updated -and [datetime]::TryParse($e.updated, [ref]$updated) -and $updated.Date -gt (Get-Date).Date.AddDays(1)) {
            $errors.Add("$($e.path): updated '$($e.updated)' is in the future")
        }
        if ($e.lines -gt $config.handoffMaximumLines) { $errors.Add("$($e.path): $($e.lines) lines; maximum is $($config.handoffMaximumLines)") }
        if ($e.characters -gt $config.handoffMaximumCharacters) { $errors.Add("$($e.path): $($e.characters) characters; maximum is $($config.handoffMaximumCharacters)") }
    }
    @($errors)
}

function Remove-HandoffEntry {
    param([Parameter(Mandatory)][string] $Id)
    $path = Join-Path (Get-HandoffDirectory) "$Id.md"
    if (-not (Test-Path -LiteralPath $path)) { throw "no handoff entry '$Id'" }
    Remove-Item -LiteralPath $path
    ".agents/handoff/$Id.md removed"
}
