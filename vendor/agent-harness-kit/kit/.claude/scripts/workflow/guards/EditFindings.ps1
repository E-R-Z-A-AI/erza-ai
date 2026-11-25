# What the edit guard says about the files one tool call writes: a protected path (scopes.json protectedPaths), or
# a path outside the writes of the task that holds the worktree. Read by the guard-edits hook.

. "$PSScriptRoot/ProtectedPaths.ps1"
. "$PSScriptRoot/../tasks/TaskContracts.ps1"

function Get-EditFindings {
    param([Parameter(Mandatory)][string] $RepoRoot, [Parameter(Mandatory)] $Payload, [string[]] $Edited)

    $rules = Get-ProtectedPathRules
    $findings = [System.Collections.Generic.List[object]]::new()
    foreach ($norm in $Edited) {
        if (-not $norm.StartsWith($RepoRoot + '/', [StringComparison]::OrdinalIgnoreCase)) { continue }
        $reasons = Get-ProtectedReasons -Relative $norm.Substring($RepoRoot.Length + 1) -Rules $rules
        if ($reasons.Count) { $findings.Add([pscustomobject]@{ kind = 'protected'; text = "Note: '$norm' is $($reasons -join ', '); edit it only when the user asked for it, never print its values, and know that the commit check refuses it without an Approved-by: trailer." }) }
    }
    foreach ($scope in @(Get-TaskWriteScopes -RepoRoot $RepoRoot)) {
        foreach ($norm in $Edited) {
            if (-not $norm.StartsWith($scope.worktree + '/', [StringComparison]::OrdinalIgnoreCase)) { continue }
            $relative = $norm.Substring($scope.worktree.Length + 1)
            $by = $scope.paths -join ', '
            $realRoot = Resolve-RealPath $scope.worktree
            $real = Resolve-RealPath $norm
            if (-not $real.Equals("$realRoot/$relative", [StringComparison]::OrdinalIgnoreCase)) {
                $where = if ($real.StartsWith($realRoot + '/', [StringComparison]::OrdinalIgnoreCase)) { $real.Substring($realRoot.Length + 1) } else { $null }
                if (-not $where -or -not (Test-GlobMatch -Path $where -Globs $scope.writes)) {
                    $findings.Add([pscustomobject]@{ kind = 'task-writes'; text = "Blocked by ${by}: '$relative' resolves through a link to '$(if ($where) { $where } else { $real })', outside this task's writes ($($scope.writes -join ', '))." })
                }
                continue
            }
            if (Test-ScopeAllows -Scope $scope -Relative $relative) { continue }
            if ($scope.invalid) {
                $findings.Add([pscustomobject]@{ kind = 'task-writes'; text = "Blocked by $($scope.contract): the contract cannot be parsed ($($scope.invalid)), so this task's writes are unknown; fix the contract first." })
                continue
            }
            if (Test-OwnContract -Scope $scope -Relative $relative) {
                $in = $Payload.tool_input
                $change = if ($null -ne $in.old_string -and $null -ne $in.new_string) { "$($in.old_string)", "$($in.new_string)" }
                          elseif ($null -ne $in.content) { $(if (Test-Path -LiteralPath $norm) { Read-TextFile $norm } else { '' }), "$($in.content)" }
                if ($Edited.Count -eq 1 -and $change -and (Test-ContractStateChange $change[0] $change[1])) { continue }
                $findings.Add([pscustomobject]@{ kind = 'task-writes'; text = "Blocked by ${by}: '$relative' is this task's own contract; the task may change only its state (blocked, claimed, active, review). Any other change is blocked here, and the completion gate and the commit check refuse it too. A wrong scope goes under '## Scope request' in REPORT.md." })
                continue
            }
            $findings.Add([pscustomobject]@{ kind = 'task-writes'; text = "Blocked by ${by}: '$relative' is outside this task's writes ($($scope.writes -join ', ')). The completion gate and the commit check refuse it too; if the task needs it, write '## Scope request' in $($scope.folders[0])/REPORT.md, set state: blocked, and stop." })
        }
    }
    @($findings)
}
