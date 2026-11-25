# What a passing check was run against: one digest over the content of a set of files. Git blob ids, so a line-ending
# conversion between two checkouts does not move it; a missing file changes it. $null when git cannot answer.

function Get-ContentFingerprint {
    param([Parameter(Mandatory)][string] $Root, [string[]] $Paths)

    [string[]] $present = @($Paths | Where-Object { $_ -and (Test-Path -LiteralPath (Join-Path $Root $_) -PathType Leaf) } |
        ForEach-Object { $_ -replace '\\', '/' } | Select-Object -Unique)
    [Array]::Sort($present, [StringComparer]::Ordinal)
    $ids = @()
    if ($present.Count -gt 0) {
        $ids = @(Invoke-Native { $present | & git -C $Root hash-object --stdin-paths 2>$null })
        if ($LASTEXITCODE -ne 0 -or $ids.Count -ne $present.Count) { return $null }
    }
    $lines = for ($i = 0; $i -lt $present.Count; $i++) { "$($ids[$i]) $($present[$i])" }
    (Get-Sha256Hex ($lines -join "`n")).Substring(0, 16)
}

# Tracked and untracked files under a root, ignored files excluded. $null outside a git work tree.
function Get-WorkTreeFiles {
    param([Parameter(Mandatory)][string] $Root)

    $files = @(Invoke-Native { & git -C $Root -c core.quotepath=off ls-files --cached --others --exclude-standard 2>$null })
    if ($LASTEXITCODE -ne 0) { return $null }
    , @($files | ForEach-Object { "$_".Trim() } | Where-Object { $_ })
}

# "<blob> <path>" for each path; "-" for a file that does not exist. $null when git cannot answer.
function Get-PathBlobs {
    param([Parameter(Mandatory)][string] $Root, [string[]] $Paths)
    [string[]] $all = @($Paths | Where-Object { $_ } | ForEach-Object { $_ -replace '\\', '/' } | Select-Object -Unique)
    [Array]::Sort($all, [StringComparer]::Ordinal)
    [string[]] $present = @($all | Where-Object { Test-Path -LiteralPath (Join-Path $Root $_) -PathType Leaf })
    $ids = @{}
    if ($present.Count -gt 0) {
        $out = @(Invoke-Native { $present | & git -C $Root hash-object --stdin-paths 2>$null })
        if ($LASTEXITCODE -ne 0 -or $out.Count -ne $present.Count) { return $null }
        for ($i = 0; $i -lt $present.Count; $i++) { $ids[$present[$i]] = "$($out[$i])".Trim() }
    }
    @($all | ForEach-Object { "$(if ($ids.ContainsKey($_)) { $ids[$_] } else { '-' }) $_" })
}
