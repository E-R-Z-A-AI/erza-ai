# workflow specs sync-index: a repository that already had numbered specs gets the rows doctor asks for. Adds only: an
# existing row or cell is never rewritten, and a row it adds says the status is unknown until a person fills it in.

$script:SpecUnknown = "status: unknown $([char]0x2014) fill in"
$script:SpecIndexFiles = @(
    [pscustomobject]@{ name = 'README.md'; header = '| # | File | Covers | Status |'; status = $true }
    [pscustomobject]@{ name = 'SPEC-INDEX.md'; header = '| # | Spec | Phase | Scope | Built |'; status = $false }
)

function Get-SpecTitle([string] $Path) {
    $heading = @((Read-TextFile $Path) -split '\r?\n' | Where-Object { $_ -match '^# ' } | Select-Object -First 1)
    if ($heading) { return ($heading[0] -replace '^#\s+', '' -replace '^\d{2}\s*[—–:-]+\s*', '').Trim() }
    ([IO.Path]::GetFileNameWithoutExtension($Path) -replace '^\d{2}-', '' -replace '-', ' ')
}

function Split-TableRow([string] $Line) { @($Line.Trim().Trim('|') -split '\|' | ForEach-Object { $_.Trim() }) }

function New-SpecRow {
    param([string[]] $Columns, [string] $Number, [string] $File, [string] $Title)
    $cells = for ($i = 0; $i -lt $Columns.Count; $i++) {
        if ($i -eq 0) { $Number }
        elseif ($Columns[$i] -match 'file|spec') { "[$File]($File)" }
        elseif ($Columns[$i] -match 'covers|title|name|what') { $Title }
        elseif ($i -eq $Columns.Count - 1) { $script:SpecUnknown }
        else { [string][char]0x2014 }
    }
    "| $($cells -join ' | ') |"
}

# Returns the file's new text and what was added; the text equals the input when nothing was missing.
function Update-SpecIndexText {
    param([string] $Text, $Index, $Specs)

    $eol = if ($Text -match "`r`n") { "`r`n" } else { "`n" }
    $lines = [System.Collections.Generic.List[string]]::new()
    if ($Text) { $lines.AddRange([string[]]@($Text -split '\r?\n')) }
    while ($lines.Count -gt 0 -and $lines[$lines.Count - 1] -eq '') { $lines.RemoveAt($lines.Count - 1) }
    $added = [System.Collections.Generic.List[string]]::new()

    $head = -1
    for ($i = 0; $i -lt $lines.Count - 1; $i++) {
        if ($lines[$i] -match '^\|\s*#' -and $lines[$i + 1] -match '^\|[\s:|-]+\|\s*$') { $head = $i; break }
    }
    if ($head -lt 0) {
        if ($lines.Count -gt 0) { $lines.Add('') }
        $lines.Add($Index.header)
        $lines.Add('|' + ('---|' * (Split-TableRow $Index.header).Count))
        $head = $lines.Count - 2
        $added.Add("a table in $($Index.name)")
    }
    $end = $head + 2
    while ($end -lt $lines.Count -and $lines[$end] -match '^\|') { $end++ }

    if ($Index.status -and $lines[$head] -notmatch '(?i)status') {
        $lines[$head] = $lines[$head].TrimEnd().TrimEnd('|').TrimEnd() + ' | Status |'
        $lines[$head + 1] = $lines[$head + 1].TrimEnd() + '---|'
        for ($r = $head + 2; $r -lt $end; $r++) { $lines[$r] = $lines[$r].TrimEnd().TrimEnd('|').TrimEnd() + " | $($script:SpecUnknown) |" }
        $added.Add("a Status column in $($Index.name)")
    }

    $columns = Split-TableRow $lines[$head]
    $body = ($lines[($head + 2)..([Math]::Max($head + 2, $end - 1))] -join "`n")
    $rows = @(foreach ($spec in $Specs) {
            if ($body -match "(?m)^\|\s*(~~)?$($spec.number)(~~)?\s*\|") { continue }
            $added.Add("row $($spec.number) in $($Index.name)")
            New-SpecRow -Columns $columns -Number $spec.number -File $spec.file -Title $spec.title
        })
    if ($rows.Count -gt 0) { $lines.InsertRange($end, [string[]]$rows) }
    [pscustomobject]@{ text = (($lines -join $eol) + $eol); added = @($added) }
}

function Invoke-SpecIndexSync {
    $root = Get-RepoRoot
    $dir = Join-Path $root '.agents/specs'
    if (-not (Test-Path -LiteralPath $dir)) { throw '.agents/specs/ does not exist; install the kit first' }
    $specs = @(Get-ChildItem -LiteralPath $dir -Filter '*.md' -File | Where-Object { $_.Name -match '^(\d{2})-' } | Sort-Object Name |
            ForEach-Object { [pscustomobject]@{ number = $_.Name.Substring(0, 2); file = $_.Name; title = Get-SpecTitle $_.FullName } })
    $changes = [System.Collections.Generic.List[string]]::new()
    foreach ($index in $script:SpecIndexFiles) {
        $path = Join-Path $dir $index.name
        $before = if (Test-Path -LiteralPath $path) { Read-TextFile $path } else { '' }
        $result = Update-SpecIndexText -Text $before -Index $index -Specs $specs
        if ($result.added.Count -eq 0) { continue }
        Write-TextFile $path $result.text
        foreach ($item in $result.added) { $changes.Add($item) }
    }
    [pscustomobject]@{ specs = $specs.Count; added = @($changes) }
}
