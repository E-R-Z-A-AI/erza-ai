# Who holds a task right now: one lease per task in the clone's shared state, so an agent in any worktree sees the task
# taken. The lease also names the task's worktree and contract, which is what lets the writes guard and the commit check
# enforce a claim made in another checkout before the contract change reaches this one.

. "$PSScriptRoot/../coordination/Lease.ps1"

$script:ClaimableStates = @('ready', 'claimed', 'active', 'blocked')

function Get-ClaimPath {
    param([Parameter(Mandatory)][string] $RepoRoot, [Parameter(Mandatory)][string] $Key)
    Join-Path (Get-SharedStateDirectory -RepoRoot $RepoRoot) "claims/$($Key -replace '[^A-Za-z0-9_-]', '__').json"
}

function ConvertTo-UtcText {
    param($UnixSeconds)
    if (-not $UnixSeconds) { return $null }
    [DateTimeOffset]::FromUnixTimeSeconds([long]$UnixSeconds).UtcDateTime.ToString('yyyy-MM-ddTHH:mm:ssZ')
}

# Every claim in the clone. Its writes are read from the contract in the checkout that claimed it, so a scope the
# orchestrator widens there reaches every guard at once; the copy taken at claim time stands in when that file is gone.
function Get-TaskClaims {
    param([Parameter(Mandatory)][string] $RepoRoot)

    $dir = Join-Path (Get-SharedStateDirectory -RepoRoot $RepoRoot) 'claims'
    if (-not (Test-Path -LiteralPath $dir)) { return @() }
    @(Get-ChildItem -LiteralPath $dir -Filter '*.json' -File | Sort-Object Name | ForEach-Object {
            $lease = Read-Lease -Path $_.FullName
            if (-not $lease -or $lease.unreadable -or -not $lease.data) { return }
            $d = $lease.data
            $writes = @($d.writes)
            $live = if ($d.source -and $d.contract) { Join-Path $d.source $d.contract }
            if ($live -and (Test-Path -LiteralPath $live -PathType Leaf)) {
                $parsed = ConvertFrom-TaskContract -File (Get-Item -LiteralPath $live) -RepoRoot $d.source
                if (-not $parsed.invalid -and @($parsed.writes).Count -gt 0) { $writes = @($parsed.writes) }
            }
            [pscustomobject]@{
                key = $d.task; path = $d.contract; folder = $d.folder; worktree = $d.worktree; writes = $writes; source = $d.source
                owner = $lease.owner; token = $lease.token; expired = [bool] $lease.expired
                claimed = ConvertTo-UtcText $lease.acquired; expires = ConvertTo-UtcText $lease.expires
            }
        })
}

function ConvertTo-ClaimSummary {
    param([Parameter(Mandatory)] $Claim)
    [pscustomobject]@{
        task = $Claim.key; agent = $Claim.owner.agent; model = $Claim.owner.model; session = $Claim.owner.session
        parent = $Claim.owner.parent; user = $Claim.owner.user; worktree = $Claim.worktree
        claimed = $Claim.claimed; expires = $Claim.expires; stale = $Claim.expired
    }
}

function Format-ClaimLine {
    param([Parameter(Mandatory)] $Claim)
    $flag = if ($Claim.expired) { '  [STALE: lease ran out]' } else { '' }
    "{0,-14} {1}  until {2}{3}" -f $Claim.key, (Format-AgentIdentity $Claim.owner), $Claim.expires, $flag
}

# Claims the task for the calling agent (HARNESS_* identity) for $LeaseSeconds. The same agent claiming again renews
# it; another agent's live claim refuses, an expired one is taken over, -Force takes any.
function Invoke-TaskClaim {
    param([Parameter(Mandatory)][string] $RepoRoot, [Parameter(Mandatory)][string] $Id, [Parameter(Mandatory)][int] $LeaseSeconds, [switch] $Force, $RunSettings, [switch] $SkipBaseline)

    $task = Get-TaskContract -RepoRoot $RepoRoot -Id $Id
    $key = "$($task.scope)/$($task.id)"
    if ($task.state -notin $script:ClaimableStates) {
        throw "$key is '$($task.state)'; only a $($script:ClaimableStates -join ', ') task can be claimed (a draft becomes ready once tasks check passes)"
    }
    $root = ($RepoRoot -replace '\\', '/').TrimEnd('/')
    $worktree = if ($task.worktree) { $task.worktree } else { $root }
    $me = Get-AgentIdentity
    $path = Get-ClaimPath -RepoRoot $RepoRoot -Key $key
    $record = New-LeaseRecord -Seconds $LeaseSeconds -Identity $me -Data ([pscustomobject]@{
            task = $key; contract = $task.path; folder = $task.folder; worktree = $worktree; writes = @($task.writes); source = $root
        })
    $outcome = 'claimed'
    while (-not (New-LeaseFile -Path $path -Record $record)) {
        $held = Read-Lease -Path $path
        if (-not $held) { continue }
        if ($held.unreadable -and -not $held.expired) { Start-Sleep -Milliseconds 200; continue }
        if (-not $held.unreadable -and (Test-SameAgent $held.owner $me)) {
            $record.acquired = $held.acquired
            Write-AtomicFile -Path $path -Value ($record | ConvertTo-Json -Depth 6 -Compress)
            $outcome = 'renewed'
            break
        }
        if (-not $held.expired -and -not $Force) {
            throw "$key is claimed by $(Format-AgentIdentity $held.owner) since $(ConvertTo-UtcText $held.acquired), lease until $(ConvertTo-UtcText $held.expires). Leave it, ask its owner, or take it with -Force"
        }
        $outcome = "taken over from $(Format-AgentIdentity $held.owner)$(if ($held.expired) { ' (lease had run out)' })"
        Remove-ExpiredLease -Path $path -Seen $held
    }

    $contractPath = Join-Path $RepoRoot $task.path
    $text = Get-Content -Encoding UTF8 -Raw -LiteralPath $contractPath
    $updated = $text
    if ($task.state -eq 'ready') { $updated = [regex]::Replace($updated, '(?m)^state:[^\r\n]*', 'state: claimed', 1) }
    if (-not $task.worktree) {
        $updated = if ($updated -match '(?m)^worktree:') { [regex]::Replace($updated, '(?m)^worktree:[^\r\n]*', "worktree: $worktree", 1) }
                   else { [regex]::Replace($updated, '(?m)^(state:[^\r\n]*)', "`$1`nworktree: $worktree", 1) }
    }
    if ($updated -ne $text) { Write-AtomicFile -Path $contractPath -Value $updated.TrimEnd("`r", "`n") }

    $baseline = $null
    $dir = if (Test-Path -LiteralPath $worktree) { $worktree } else { $RepoRoot }
    $hasBaseline = Test-Path -LiteralPath (Join-Path $dir "$($task.folder)/REPORT.md") -PathType Leaf
    if ($hasBaseline) { $hasBaseline = [bool] (Get-TaskBaseline (Get-Content -Encoding UTF8 -Raw -LiteralPath (Join-Path $dir "$($task.folder)/REPORT.md"))) }
    if ($task.state -eq 'ready' -and -not $hasBaseline -and $task.accept.Count -gt 0) {
        $baseline = try { Invoke-TaskBaseline -Task $task -WorkingDirectory $dir -RunSettings $RunSettings -Skip:$SkipBaseline }
                    catch { [pscustomobject]@{ status = 'error'; warning = "the baseline could not run, so it is not recorded: $($_.Exception.Message)" } }
    }

    [pscustomobject]@{ task = $key; outcome = $outcome; holder = $me; worktree = $worktree; expires = ConvertTo-UtcText $record.expires; baseline = if ($baseline) { $baseline.status }; warning = if ($baseline) { $baseline.warning } }
}

function Invoke-TaskRelease {
    param([Parameter(Mandatory)][string] $RepoRoot, [Parameter(Mandatory)][string] $Id, [switch] $Force)

    $found = @(Get-TaskClaims -RepoRoot $RepoRoot | Where-Object { $_.key -eq $Id -or ($_.key -split '/', 2)[1] -eq $Id })
    if ($found.Count -eq 0) { throw "no claim on '$Id'" }
    if ($found.Count -gt 1) { throw "'$Id' names $($found.Count) claims; use scope/id: $(($found | ForEach-Object key) -join ', ')" }
    $claim = $found[0]
    if (-not $claim.expired -and -not $Force -and -not (Test-SameAgent $claim.owner (Get-AgentIdentity))) {
        throw "$($claim.key) is held by $(Format-AgentIdentity $claim.owner) until $($claim.expires); only its holder releases a live claim, or -Force"
    }
    Remove-Lease -Path (Get-ClaimPath -RepoRoot $RepoRoot -Key $claim.key) -Token $claim.token
    [pscustomobject]@{ task = $claim.key; released = $true; holder = $claim.owner }
}

# The write scopes in force, one per worktree: this checkout's contracts that hold a worktree, plus every claim in the
# clone. One worktree's writes are unioned, so a scope widened in any checkout reaches the guard in all of them.
function Get-TaskWriteScopes {
    param([Parameter(Mandatory)][string] $RepoRoot)

    $contracts = @(Get-TaskContracts -RepoRoot $RepoRoot | Where-Object { $_.state -in ($script:TaskActiveStates + 'blocked') -and $_.worktree })
    $entries = @($contracts | Where-Object { -not $_.invalid } |
            ForEach-Object { [pscustomobject]@{ worktree = $_.worktree; writes = $_.writes; folder = $_.folder; path = $_.path } })
    $entries += @(Get-TaskClaims -RepoRoot $RepoRoot | Where-Object { $_.worktree } |
            ForEach-Object { [pscustomobject]@{ worktree = $_.worktree; writes = $_.writes; folder = $_.folder; path = "$($_.path) (claimed by $($_.owner.agent))" } })
    @($entries | Group-Object { $_.worktree.ToLowerInvariant() } | ForEach-Object {
            [pscustomobject]@{
                worktree = $_.Group[0].worktree
                writes   = @($_.Group | ForEach-Object { $_.writes } | Where-Object { $_ } | Select-Object -Unique)
                folders  = @($_.Group | ForEach-Object { $_.folder } | Where-Object { $_ } | Select-Object -Unique)
                paths    = @($_.Group | ForEach-Object { $_.path } | Select-Object -Unique)
                invalid  = $null
            }
        })
    # A contract that does not parse has unknown writes: its worktree may change only that contract, so it can be fixed.
    @($contracts | Where-Object { $_.invalid } | ForEach-Object {
            [pscustomobject]@{ worktree = $_.worktree; writes = @(); folders = @(); paths = @($_.path); invalid = $_.invalid; contract = $_.path }
        })
}

# The path is inside the worktree and allowed: under a task folder, or matched by a `writes` glob. The task's own
# CONTRACT.md is not part of its folder: a task that could edit it could widen its own writes.
function Test-ScopeAllows {
    param([Parameter(Mandatory)] $Scope, [Parameter(Mandatory)][string] $Relative)
    if ($Scope.invalid) {
        return $Relative.Equals($Scope.contract, [StringComparison]::OrdinalIgnoreCase) -or
            $Relative.Equals(($Scope.contract -replace 'CONTRACT\.md$', 'contract.json'), [StringComparison]::OrdinalIgnoreCase)
    }
    # contract.json is what the task is held to: never allowed, whatever writes says, or a task could widen itself.
    if ($Scope.folders | Where-Object { $Relative.Equals("$_/contract.json", [StringComparison]::OrdinalIgnoreCase) }) { return $false }
    if (-not (Test-OwnContract -Scope $Scope -Relative $Relative) -and
        ($Scope.folders | Where-Object { $Relative.StartsWith($_ + '/', [StringComparison]::OrdinalIgnoreCase) })) { return $true }
    Test-GlobMatch -Path $Relative -Globs $Scope.writes
}

function Test-OwnContract {
    param([Parameter(Mandatory)] $Scope, [Parameter(Mandatory)][string] $Relative)
    [bool] ($Scope.folders | Where-Object { $Relative.Equals("$_/CONTRACT.md", [StringComparison]::OrdinalIgnoreCase) })
}

# The one change a task may make to its own contract: its state, to one that keeps the guard on, plus the worktree
# line `tasks claim` adds where there was none. Everything else is what the task is held to.
function Test-ContractStateChange {
    param([AllowEmptyString()][string] $Before, [AllowEmptyString()][string] $After)
    $lines = { param($t) @("$t" -replace '\r', '' -split '\n') }
    $states = @(& $lines $After | Where-Object { $_ -match '^state:' } | ForEach-Object { ($_ -replace '^state:\s*', '' -replace '\s+#.*$', '').Trim() })
    if ($states | Where-Object { $_ -notin ($script:TaskActiveStates + 'blocked') }) { return $false }
    $drop = if (& $lines $Before | Where-Object { $_ -match '^worktree:' }) { '^state:' } else { '^(state|worktree):' }
    $strip = { param($t) (@(& $lines $t | Where-Object { $_ -notmatch $drop }) -join "`n").TrimEnd("`n") }
    (& $strip $Before) -ceq (& $strip $After)
}
