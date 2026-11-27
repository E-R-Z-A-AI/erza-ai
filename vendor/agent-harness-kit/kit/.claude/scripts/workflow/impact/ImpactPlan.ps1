# Changed paths -> the scopes that own them, the scopes downstream of those, the docs the change
# owes, and the gates worth running. The point is to stop a session either building everything or
# guessing which half it broke.

$ErrorActionPreference = 'Stop'

. "$PSScriptRoot/../scopes/ProjectGraph.ps1"

function Get-ChangedPaths {
    param([string] $Base)

    $root = Get-RepoRoot
    $commands = @(
        @('diff', '--name-only', '--find-renames'),
        @('diff', '--cached', '--name-only', '--find-renames'),
        @('ls-files', '--others', '--exclude-standard')
    )
    if ($Base) { $commands += , @('diff', '--name-only', '--find-renames', "$Base...HEAD") }

    $paths = [System.Collections.Generic.HashSet[string]]::new()
    foreach ($command in $commands) {
        $output = Invoke-Native { & git -C $root -c core.quotepath=off @command 2>&1 }
        if ($LASTEXITCODE -ne 0) { throw "git $($command -join ' ') failed: $output" }
        # stderr lines ("warning: in the working copy of ...") arrive as error records; they are not paths.
        foreach ($line in @($output | Where-Object { $_ -isnot [System.Management.Automation.ErrorRecord] })) {
            $value = "$line".Trim()
            if ($value) { [void] $paths.Add(($value -replace '\\', '/')) }
        }
    }
    @($paths) | Sort-Object
}

# The docs the scopes owning these paths name (scopes.json `docs`): what to update when the change closes, and what
# the weekly drift report compares with the code.
function Get-MaintenanceDebts {
    param([string[]] $Paths, $Scopes)

    $debts = [System.Collections.Generic.List[string]]::new()
    foreach ($path in $Paths) {
        foreach ($scope in @(Resolve-ScopeChain -Path $path -Scopes $Scopes)) {
            foreach ($doc in @($scope.docs)) { if (-not $debts.Contains($doc)) { $debts.Add($doc) } }
        }
    }
    @($debts)
}

function Get-ImpactPlan {
    param([Parameter(Mandatory)][string[]] $Paths, $Config, $Scopes, $ProjectEdges)

    if (-not $Config) { $Config = Import-ScopeConfig }
    if (-not $Scopes) { $Scopes = Get-Scopes -Config $Config }
    if (-not $ProjectEdges) { $ProjectEdges = (Get-ProjectEdges -Config $Config -Scopes $Scopes).edges }

    $byId = @{}
    foreach ($scope in $Scopes) { $byId[$scope.id] = $scope }

    $direct = [System.Collections.Generic.HashSet[string]]::new()
    $unowned = [System.Collections.Generic.List[string]]::new()
    $context = [System.Collections.Generic.List[string]]::new()
    foreach ($path in $Paths) {
        $chain = Resolve-ScopeChain -Path $path -Scopes $Scopes
        if ($chain.Count -eq 0) { $unowned.Add($path); continue }
        foreach ($scope in $chain) {
            [void] $direct.Add($scope.id)
            foreach ($reference in $scope.context) {
                if (-not $context.Contains($reference)) { $context.Add($reference) }
            }
        }
    }

    # Downstream closure: a scope is impacted when anything it depends on is impacted.
    $dependencies = Get-DependencyMap -Scopes $Scopes -ProjectEdges $ProjectEdges
    $impacted = [System.Collections.Generic.HashSet[string]]::new($direct)
    $changed = $true
    while ($changed) {
        $changed = $false
        foreach ($scope in $Scopes) {
            if ($impacted.Contains($scope.id)) { continue }
            foreach ($dependency in $dependencies[$scope.id]) {
                if ($impacted.Contains($dependency)) { [void] $impacted.Add($scope.id); $changed = $true; break }
            }
        }
    }

    $plan = [System.Collections.Generic.List[object]]::new()
    foreach ($id in @($impacted | Sort-Object)) {
        $reason = if ($direct.Contains($id)) { 'direct' } else { 'downstream' }
        foreach ($name in $byId[$id].verification) {
            $command = $Config.commands.$name
            $existing = $plan | Where-Object { $_.command -eq $command.command -and $_.workingDirectory -eq $command.workingDirectory }
            if ($existing) {
                if ($reason -eq 'direct') { $existing[0].reason = 'direct' }
                if (-not $existing[0].scopes.Contains($id)) { $existing[0].scopes += $id }
                continue
            }
            $plan.Add([pscustomobject]@{
                    name             = $name
                    operation        = $command.operation
                    command          = $command.command
                    workingDirectory = if ($command.workingDirectory) { $command.workingDirectory } else { '.' }
                    optional         = [bool] $command.optional
                    full             = [bool] $command.full
                    hostOnly         = [bool] $command.hostOnly
                    note             = $command.note
                    reason           = $reason
                    scopes           = @($id)
                })
        }
    }

    $debts = @(Get-MaintenanceDebts -Paths $Paths -Scopes $Scopes)
    $owners = @($direct | Sort-Object | ForEach-Object { $byId[$_] })
    $entryFiles = [System.Collections.Generic.List[string]]::new()
    foreach ($owner in $owners) { foreach ($file in @($owner.entryFiles)) { if (-not $entryFiles.Contains($file)) { $entryFiles.Add($file) } } }

    [pscustomobject]@{
        schema            = 1
        changedPaths      = @($Paths)
        scopes            = @($owners | ForEach-Object { [pscustomobject]@{ id = $_.id; title = $_.title; kind = $_.kind; paths = @($_.paths); entryFiles = @($_.entryFiles); docs = @($_.docs); context = @($_.context); verification = @($_.verification); protected = [bool] $_.protected } })
        entryFiles        = @($entryFiles)
        docs              = $debts
        unownedPaths      = @($unowned)
        directScopes      = @($direct | Sort-Object)
        impactedScopes    = @($impacted | Sort-Object)
        crossScope        = $direct.Count -gt 1
        protectedTouched  = @($direct | Where-Object { $byId[$_].protected } | Sort-Object)
        context           = @($context)
        maintenanceDebts  = $debts
        verification      = @($plan)
    }
}
