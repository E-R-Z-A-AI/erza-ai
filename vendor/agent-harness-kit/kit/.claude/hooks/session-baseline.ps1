# The git state a session started from, so Stop can tell what this session changed by any tool, the shell included.
# Kept in the temp folder per session id: HEAD, then the blob of every file already dirty at SessionStart.

. (Join-Path $PSScriptRoot '../../.claude/scripts/workflow/platform/Portability.ps1')
. (Join-Path $PSScriptRoot '../../.claude/scripts/workflow/evidence/Fingerprint.ps1')

function Get-SessionStatePath {
    param([string] $SessionId)
    if (-not $SessionId) { return $null }
    $dir = Join-Path ([IO.Path]::GetTempPath()) 'agent-harness-sessions'
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    Join-Path $dir (($SessionId -replace '[^A-Za-z0-9_-]', '_') + '.start')
}

# Tracked changes against $Base (everything tracked when there is no commit yet) and untracked files, repo-relative.
function Get-ChangedSince {
    param([Parameter(Mandatory)][string] $RepoRoot, [string] $Base)
    $tracked = if ($Base) { Invoke-Native { & git -C $RepoRoot -c core.quotepath=off diff --name-only $Base 2>$null } }
               else { Invoke-Native { & git -C $RepoRoot -c core.quotepath=off ls-files --cached 2>$null } }
    $untracked = Invoke-Native { & git -C $RepoRoot -c core.quotepath=off ls-files --others --exclude-standard 2>$null }
    @(@($tracked) + @($untracked) | ForEach-Object { "$_".Trim() } | Where-Object { $_ } | Select-Object -Unique)
}

# SessionStart. False outside a git work tree: there is no state to compare with.
function Set-SessionBaseline {
    param([string] $SessionId, [Parameter(Mandatory)][string] $RepoRoot)
    $state = Get-SessionStatePath -SessionId $SessionId
    if (-not $state) { return $false }
    $null = Invoke-Native { & git -C $RepoRoot rev-parse --is-inside-work-tree 2>$null }
    if ($LASTEXITCODE -ne 0) { return $false }
    $head = "$(Invoke-Native { & git -C $RepoRoot rev-parse --verify -q HEAD 2>$null })".Trim()
    $dirty = @(Get-PathBlobs -Root $RepoRoot -Paths (Get-ChangedSince -RepoRoot $RepoRoot -Base $head))
    Write-TextLines $state (@($head) + $dirty)
    $true
}

# The files changed since SessionStart: clean then and changed now, or dirty then with other content now. $null
# without a baseline.
function Get-SessionChanges {
    param([string] $SessionId, [Parameter(Mandatory)][string] $RepoRoot)
    $state = Get-SessionStatePath -SessionId $SessionId
    if (-not $state -or -not (Test-Path -LiteralPath $state)) { return $null }
    $lines = @(Get-Content -LiteralPath $state -Encoding utf8)
    $head = if ($lines.Count) { "$($lines[0])".Trim() } else { '' }
    $before = @{}
    foreach ($l in @($lines | Select-Object -Skip 1)) { $p = $l.IndexOf(' '); if ($p -gt 0) { $before[$l.Substring($p + 1)] = $l.Substring(0, $p) } }
    $now = @(Get-PathBlobs -Root $RepoRoot -Paths (Get-ChangedSince -RepoRoot $RepoRoot -Base $head))
    $paths = @(foreach ($l in $now) {
            $p = $l.IndexOf(' '); $path = $l.Substring($p + 1)
            if (-not $before.ContainsKey($path) -or $before[$path] -ne $l.Substring(0, $p)) { $path }
        })
    [pscustomobject]@{ head = $head; paths = $paths }
}

# True when this session was already told $Note; marks it told.
function Test-SessionNoted {
    param([string] $SessionId, [Parameter(Mandatory)][string] $Note)
    $state = Get-SessionStatePath -SessionId $SessionId
    if (-not $state) { return $false }
    $marker = "$state.$Note"
    if (Test-Path -LiteralPath $marker) { return $true }
    Write-TextLines $marker ''
    $false
}
