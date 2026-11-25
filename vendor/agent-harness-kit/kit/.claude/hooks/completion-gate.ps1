# Stop: product files changed since SessionStart (any tool, the shell included) and no recorded check ran after the
# last change -> block once, naming the command to run from the repository root. Inside a task's worktree, a change
# outside its writes blocks first. Evaluation that cannot happen fails open, said in a message and recorded.
$ErrorActionPreference = 'Stop'

. (Join-Path $PSScriptRoot '../../.claude/scripts/workflow/platform/Portability.ps1')
. (Join-Path $PSScriptRoot '../../.claude/scripts/workflow/metrics/MetricsLog.ps1')
$here = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$payload = try { [Console]::In.ReadToEnd() | ConvertFrom-Json } catch { $null }
$session = if ($payload) { "$($payload.session_id)" } else { '' }
$log = @{ RepoRoot = $here; Hook = 'completion-gate'; Session = $session }

function Exit-Open([string] $Reason, [string] $Message) {
    Add-MetricEvent @log -Decision fail-open -Extra @{ reason = $Reason }
    if ($Message) { ConvertTo-StableJson -Compress ([ordered]@{ systemMessage = "Completion gate: $Message" }) }
    exit 0
}
trap { Exit-Open 'error' "it could not evaluate this stop ($($_.Exception.Message)), so it let the stop through." }

if (-not $payload) { Exit-Open 'no-input' 'the hook input was not JSON, so it let the stop through.' }
. (Join-Path $PSScriptRoot 'session-baseline.ps1')
# Usage is measured on every stop, before anything is decided; a transcript that cannot be read changes nothing.
if ($session -and $payload.transcript_path -and (Test-Path -LiteralPath "$($payload.transcript_path)")) {
    try {
        . (Join-Path $here '.claude/scripts/workflow/metrics/TranscriptUsage.ps1')
        $usage = Update-TranscriptUsage -Transcript "$($payload.transcript_path)" -StatePath "$(Get-SessionStatePath -SessionId $session).usage"
        $prices = try { (Read-TextFile (Join-Path $here '.agents/harness/context.json') | ConvertFrom-Json).modelPrices } catch { $null }
        $extra = @{ costUsd = Get-UsageCost -Usage $usage -Prices $prices }
        foreach ($p in $usage.PSObject.Properties) { $extra[$p.Name] = $p.Value }
        Add-MetricEvent -RepoRoot $here -Session $session -Hook session-usage -Decision measured -Extra $extra
    }
    catch { Add-MetricEvent -RepoRoot $here -Session $session -Hook session-usage -Decision unreadable -Extra @{ reason = "$($_.Exception.Message)" } }
}

# Without this the block fires again on the stop it just caused, forever.
if ($payload.stop_hook_active) { Add-MetricEvent @log -Decision release-active; exit 0 }

. (Join-Path $here '.claude/scripts/workflow/checks/CompletionCheck.ps1')
$since = Get-SessionChanges -SessionId $session -RepoRoot $here
if ($null -eq $since) {
    . (Join-Path $here '.claude/scripts/workflow/doctor/NestedRepositories.ps1')
    $refusal = Get-ParentFolderRefusal -RepoRoot $here
    if ($refusal) {
        Add-MetricEvent @log -Decision block-parent-folder
        ConvertTo-StableJson -Compress ([ordered]@{ decision = 'block'; reason = "Completion gate: $refusal" })
        exit 0
    }
    Exit-Open 'no-baseline' 'no git baseline was recorded at SessionStart (not a git repository, or the session began before the kit was installed), so it cannot tell what changed and let the stop through.'
}
$root = ($here -replace '\\', '/').TrimEnd('/')

$outside = Get-OutsideTaskWrites -RepoRoot $here -Since $since
if ($outside) {
    Add-MetricEvent @log -Decision block-writes -Paths $outside.paths
    ConvertTo-StableJson -Compress ([ordered]@{ decision = 'block'; reason = (Format-OutsideWritesReason $outside) })
    exit 0
}

$plan = Get-CompletionPlan -RepoRoot $here -Paths $since.paths
if ($plan.product.Count -eq 0) { Add-MetricEvent @log -Decision pass -Extra @{ reason = 'no-product-change' }; exit 0 }
if ($plan.owed.Count -eq 0) {
    $said = Test-SessionNoted -SessionId $session -Note 'no-check'
    Exit-Open 'no-check-configured' $(if (-not $said) { "product files changed ($(Format-PathList $plan.product 4)) but no scope in .agents/harness/scopes.json names a verification command for them, so there is nothing to ask for. Add one, and this gate asks for it." })
}
$state = Get-CheckState -RepoRoot $here -Plan $plan
if ($state.checked) { Add-MetricEvent @log -Decision pass -Paths $plan.covered -Extra @{ reason = 'existing-checks-passed' }; exit 0 }

Add-MetricEvent @log -Decision block -Paths $state.unchecked -Extra @{ commands = @($plan.owed | ForEach-Object { $_.command }); failed = [bool] $state.failed }
ConvertTo-StableJson -Compress ([ordered]@{ decision = 'block'; reason = (Format-GateReason -Plan $plan -State $state -BaseHead $since.head -RepoRoot $here) })
exit 0
