# PreToolUse on Edit|Write. A task write outside the task contract is denied: the contract is explicit and the way out is
# a Scope request. A protected path asks the user, because the user may have asked for that edit. Writes through the
# shell are not seen here; the commit check and the completion gate enforce from git state.
$ErrorActionPreference = 'Stop'

. (Join-Path $PSScriptRoot '../../.claude/scripts/workflow/platform/Portability.ps1')
. (Join-Path $PSScriptRoot '../../.claude/scripts/workflow/metrics/MetricsLog.ps1')
$repoRoot = ((Resolve-Path (Join-Path $PSScriptRoot '../..')).Path -replace '\\', '/').TrimEnd('/')
$payload = try { [Console]::In.ReadToEnd() | ConvertFrom-Json } catch { $null }
$session = if ($payload) { "$($payload.session_id)" } else { '' }
# A guard that fails lets the edit through; the failure is recorded.
trap { Add-MetricEvent -RepoRoot $repoRoot -Hook guard-edits -Decision fail-open -Session $session -Extra @{ reason = "$($_.Exception.Message)" }; exit 0 }
if (-not $payload) { Add-MetricEvent -RepoRoot $repoRoot -Hook guard-edits -Decision fail-open -Extra @{ reason = 'no-input' }; exit 0 }

. "$PSScriptRoot/edit-paths.ps1"
. (Join-Path $PSScriptRoot '../../.claude/scripts/workflow/guards/EditFindings.ps1')
$edited = @(Get-EditedPaths -Payload $payload -RepoRoot $repoRoot)
$findings = @(Get-EditFindings -RepoRoot $repoRoot -Payload $payload -Edited $edited)
if ($findings.Count -eq 0) { Add-MetricEvent -RepoRoot $repoRoot -Hook guard-edits -Decision silent -Paths $edited -Session $session; exit 0 }

$text = ($findings | ForEach-Object { $_.text }) -join ' '
$output = [ordered]@{ hookEventName = 'PreToolUse'; additionalContext = $text }
$decision = if ($findings | Where-Object { $_.kind -eq 'task-writes' }) { 'deny' } elseif ($findings | Where-Object { $_.kind -eq 'protected' }) { 'ask' } else { 'warn' }
if ($decision -ne 'warn') { $output.permissionDecision = $decision; $output.permissionDecisionReason = $text }
Add-MetricEvent -RepoRoot $repoRoot -Hook guard-edits -Decision $decision -Paths $edited -Session $session -Extra @{ kinds = @($findings | ForEach-Object { $_.kind } | Select-Object -Unique) }
ConvertTo-StableJson -Compress ([ordered]@{ hookSpecificOutput = $output })
exit 0
