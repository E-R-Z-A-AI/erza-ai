# SessionStart: records the git baseline the completion gate compares with, and prints the few lines a session needs:
# what the gate asks for, where lessons go, the open streams. Stdout becomes session context.

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '../../.claude/scripts/workflow/platform/Portability.ps1')
. (Join-Path $PSScriptRoot '../../.claude/scripts/workflow/scopes/ScopeModel.ps1')
$payload = try { [Console]::In.ReadToEnd() | ConvertFrom-Json } catch { $null }

$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$workflow = Join-Path $root '.claude/scripts/workflow/workflow.ps1'
$brief = { param([string[]] $Arguments) @(& $workflow @Arguments *>&1 | ForEach-Object { "$_" } | Where-Object { $_ } | Select-Object -First 8 |
        ForEach-Object { if ($_.Length -gt 140) { $_.Substring(0, 137) + '...' } else { $_ } }) }
$streams = & $brief 'handoff', 'show'
$claims = if ((Get-HarnessProfile -RepoRoot $root) -eq 'full') { & $brief 'tasks', 'claims' }
. (Join-Path $root '.claude/scripts/workflow/coordination/AgentIdentity.ps1')
$me = Get-AgentIdentity -SessionId $payload.session_id
. (Join-Path $root '.claude/scripts/workflow/metrics/MetricsLog.ps1')
Add-MetricEvent -RepoRoot $root -Hook session-brief -Decision start -Session $payload.session_id
. "$PSScriptRoot/session-baseline.ps1"
$null = Set-SessionBaseline -SessionId $payload.session_id -RepoRoot $root
. (Join-Path $root '.claude/scripts/workflow/tasks/TaskContracts.ps1')
. (Join-Path $root '.claude/scripts/workflow/commit/CommitGuard.ps1')
$hookWarning = Get-CommitHookWarning -RepoRoot $root
$sharedHooks = if (-not $hookWarning) { Get-SharedHooksNote -RepoRoot $root }
. (Join-Path $root '.claude/scripts/workflow/doctor/NestedRepositories.ps1')
$nestedWarning = Get-NestedRepositoryWarning -RepoRoot $root

Write-Output 'SESSION BRIEF (.agents/HARNESS.md)'
Write-Output '1. Product code changed: the Stop gate asks for a recorded check, `sh .claude/scripts/workflow/workflow verify -Execute` from the repository root (`workflow.ps1` under PowerShell).'
Write-Output '2. A lesson or rule worth keeping goes to `workflow propose "<at most five lines>" -Session <this session>`, never straight into AGENTS.md or decisions/.'
Write-Output '3. Work that remains goes in your own .agents/handoff/<stream>.md.'
Write-Output 'Open streams (status  id  next):'
if ($streams.Count -eq 0) { Write-Output '  none' } else { $streams | ForEach-Object { Write-Output "  $_" } }
if ($null -ne $claims) {
    Write-Output 'Claimed tasks (`workflow.ps1 tasks claim <id>` before working one; a task claimed by another agent is theirs):'
    $claims | ForEach-Object { Write-Output "  $_" }
}
if ($hookWarning) { Write-Output "WARNING: $hookWarning." }
if ($sharedHooks) { Write-Output "NOTE: $sharedHooks." }
if ($nestedWarning) { Write-Output "WARNING: $nestedWarning." }
Write-Output "You are $(Format-AgentIdentity $me); claims and accept evidence record it$(if (-not $env:HARNESS_AGENT) { ' (HARNESS_AGENT, HARNESS_MODEL, HARNESS_SESSION, HARNESS_PARENT are unset, so this is a guess)' })."
exit 0
