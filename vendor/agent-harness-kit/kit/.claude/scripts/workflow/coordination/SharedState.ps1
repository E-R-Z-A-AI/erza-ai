# State every checkout of this clone must see at once (task claims, locks) lives under the common git dir: all
# worktrees share it and no commit carries it. A tracked file cannot do this job, because each worktree holds its own
# branch's copy until a merge.

. "$PSScriptRoot/../platform/Portability.ps1"

function Get-SharedStateDirectory {
    param([Parameter(Mandatory)][string] $RepoRoot)

    # Asked of git once per root and process: a hook reads claims and writes the log, and each git start costs.
    if (-not $script:SharedStateDirectories) { $script:SharedStateDirectories = @{} }
    if ($script:SharedStateDirectories.ContainsKey($RepoRoot)) { return $script:SharedStateDirectories[$RepoRoot] }
    $script:SharedStateDirectories[$RepoRoot] = Get-SharedStateDirectoryFromGit -RepoRoot $RepoRoot
    $script:SharedStateDirectories[$RepoRoot]
}

function Get-SharedStateDirectoryFromGit {
    param([Parameter(Mandatory)][string] $RepoRoot)

    $common = Invoke-Native { & git -C $RepoRoot rev-parse --git-common-dir 2>$null }
    $base = if ($LASTEXITCODE -eq 0 -and $common) { (Get-FullPath "$common".Trim() $RepoRoot) }
            else {
                $hash = (Get-Sha256Hex $RepoRoot.ToLowerInvariant()).Substring(0, 16)
                Join-Path ([IO.Path]::GetTempPath()) "agent-harness-$hash"
            }
    Join-Path $base 'agent-harness'
}

# Readers never see a half-written file: the bytes go to a temp file beside the target, then one rename replaces it.
# Windows refuses the rename while a reader holds the target open, so it is retried briefly.
function Write-AtomicFile {
    param([Parameter(Mandatory)][string] $Path, [Parameter(Mandatory)][AllowEmptyString()][string] $Value)

    $dir = Split-Path -Parent (Get-FullPath $Path)
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $temp = Join-Path $dir ".$([IO.Path]::GetFileName($Path)).$([guid]::NewGuid().ToString('N')).tmp"
    Write-TextLines $temp $Value
    for ($try = 1; ; $try++) {
        try { Move-FileReplacing $temp $Path; return }
        catch [IO.IOException], [UnauthorizedAccessException] {
            if ($try -ge 20) { Remove-Item -LiteralPath $temp -ErrorAction SilentlyContinue; throw }
            Start-Sleep -Milliseconds (25 * $try)
        }
    }
}
