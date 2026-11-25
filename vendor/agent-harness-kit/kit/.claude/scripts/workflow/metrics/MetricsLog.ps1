# What the harness did, one JSON line per event in .agents/metrics/events.jsonl (git-ignored): hook runs, checks, gate
# blocks, fail-open events. Paths, commands and numbers only; never file contents or secret values.

. "$PSScriptRoot/../platform/Portability.ps1"

$script:MetricsDefaultBytes = 4194304

function Get-MetricsDirectory {
    param([Parameter(Mandatory)][string] $RepoRoot)
    Join-Path $RepoRoot '.agents/metrics'
}

function Get-MetricsLimit {
    param([Parameter(Mandatory)][string] $RepoRoot)
    $config = Join-Path $RepoRoot '.agents/harness/context.json'
    $limit = try { [int64] (Read-TextFile $config | ConvertFrom-Json).metricsMaxBytes } catch { 0 }
    if ($limit -gt 0) { $limit } else { $script:MetricsDefaultBytes }
}

# The runtime that started the hook; HARNESS_AGENT, set by a launcher, wins.
function Get-MetricTool {
    if ($env:HARNESS_AGENT) { $env:HARNESS_AGENT } elseif ($env:CLAUDECODE) { 'claude-code' } elseif ($env:CODEX_SANDBOX -or $env:CODEX_HOME) { 'codex' } else { 'unknown' }
}

# Never throws: a hook that cannot record still decides. Past the limit the file moves to events.1.jsonl, so the log
# holds at most twice the limit.
function Add-MetricEvent {
    param([Parameter(Mandatory)][string] $RepoRoot, [Parameter(Mandatory)][string] $Hook, [Parameter(Mandatory)][string] $Decision,
        [string[]] $Paths, [string] $Session, [hashtable] $Extra)
    try {
        $dir = Get-MetricsDirectory -RepoRoot $RepoRoot
        if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
        $file = Join-Path $dir 'events.jsonl'
        $root = ($RepoRoot -replace '\\', '/').TrimEnd('/')
        $relative = @($Paths | Where-Object { $_ } | ForEach-Object {
                $p = $_ -replace '\\', '/'
                if ($p.StartsWith("$root/", [StringComparison]::OrdinalIgnoreCase)) { $p.Substring($root.Length + 1) } else { $p }
            })
        $entry = [ordered]@{
            time = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss.fffZ'); hook = $Hook; decision = $Decision
            paths = $relative; session = $(if ($env:HARNESS_SESSION) { $env:HARNESS_SESSION } elseif ($Session) { $Session } else { $null })
            tool = Get-MetricTool; model = $(if ($env:HARNESS_MODEL) { $env:HARNESS_MODEL } else { $null }); root = $root
        }
        # Set by .claude/hooks/run before the interpreter starts, so the figure includes its start-up.
        if ($env:HARNESS_HOOK_T0 -match '^\d+$') { $entry.ms = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - [int64]$env:HARNESS_HOOK_T0 }
        if ($Extra) { foreach ($k in $Extra.Keys) { $entry[$k] = $Extra[$k] } }
        $line = ConvertTo-StableJson -Compress $entry
        if ((Test-Path -LiteralPath $file) -and (Get-Item -LiteralPath $file).Length -gt (Get-MetricsLimit -RepoRoot $RepoRoot)) {
            Move-FileReplacing $file (Join-Path $dir 'events.1.jsonl')
        }
        for ($try = 1; $try -le 20; $try++) {
            try { Add-TextLine $file $line; return }
            catch [IO.IOException] { Start-Sleep -Milliseconds (20 * $try) }
        }
    }
    catch { }
}

# -Contains keeps only lines holding one of the strings before any is parsed: the gate reads one session's lines.
function Get-MetricEvents {
    param([Parameter(Mandatory)][string] $RepoRoot, [string[]] $Contains)
    $dir = Get-MetricsDirectory -RepoRoot $RepoRoot
    @(foreach ($name in 'events.1.jsonl', 'events.jsonl') {
            $file = Join-Path $dir $name
            if (-not (Test-Path -LiteralPath $file)) { continue }
            foreach ($line in (Read-TextFile $file) -split "`n") {
                if (-not $line.Trim()) { continue }
                if ($Contains) {
                    $keep = $false
                    foreach ($c in $Contains) { if ($line.Contains($c)) { $keep = $true; break } }
                    if (-not $keep) { continue }
                }
                $entry = try { $line | ConvertFrom-Json } catch { $null }
                if (-not $entry) { continue }
                # PowerShell 7 turns an ISO string into a DateTime; 5.1 does not. One text form for both.
                if ($entry.time -is [datetime]) { $entry.time = $entry.time.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ') }
                $entry
            }
        }) | Sort-Object { "$($_.time)" }
}
