# A private list of literals (client names, internal hosts, a personal email) that must not reach history, kept in a
# file outside the repository and named by `git config hooks.blockedLiteralsFile`. Unset means no check.

function Get-BlockedLiterals {
    param([Parameter(Mandatory)][string] $RepoRoot)
    $configured = "$(Invoke-Native { & git -C $RepoRoot config --get hooks.blockedLiteralsFile 2>$null })".Trim()
    if (-not $configured) { return $null }
    if ($configured -match '^~(?=[/\\]|$)') { $configured = [Environment]::GetFolderPath('UserProfile') + $configured.Substring(1) }
    if (-not (Test-Path -LiteralPath $configured -PathType Leaf)) { return [pscustomobject]@{ path = $configured; literals = $null } }
    [pscustomobject]@{ path = $configured; literals = @((Read-TextFile $configured) -split '\r?\n' | ForEach-Object { $_.Trim() } | Where-Object { $_ }) }
}

function Find-BlockedLiterals {
    param([Parameter(Mandatory)][string] $RepoRoot, $Added)

    $list = Get-BlockedLiterals -RepoRoot $RepoRoot
    if (-not $list) { return }
    if ($null -eq $list.literals) { "hooks.blockedLiteralsFile names a file that does not exist: $($list.path) - fix the setting (git config hooks.blockedLiteralsFile), or unset it"; return }
    if ($list.literals.Count -eq 0) { return }
    foreach ($added in @($Added)) {
        foreach ($literal in $list.literals) {
            if ($added.text.IndexOf($literal, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
                "$($added.file):$($added.line) adds a literal from your private blocked list (hooks.blockedLiteralsFile; not printed) - remove it, history is shared and permanent"
                break
            }
        }
    }
}
