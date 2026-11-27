# Executes a verification plan and keeps the evidence.
# Default is the narrow, honest set: commands owned by directly-changed scopes, tests excluded -
# this repo's standing rule is build-only unless the user asks for tests.

$ErrorActionPreference = 'Stop'

. "$PSScriptRoot/../scopes/ScopeModel.ps1"
. "$PSScriptRoot/../evidence/Fingerprint.ps1"
. "$PSScriptRoot/../coordination/AgentIdentity.ps1"
. "$PSScriptRoot/../checks/CheckRunner.ps1"

function Select-VerificationCommands {
    param([Parameter(Mandatory)] $Plan, [switch] $IncludeDownstream, [switch] $IncludeTests, [switch] $Full)

    $selected = [System.Collections.Generic.List[object]]::new()
    $skipped = [System.Collections.Generic.List[object]]::new()
    foreach ($item in @($Plan)) {
        $reason = $null
        if ($item.full -and -not $Full) { $reason = 'full profile only (pass -Full)' }
        elseif ($item.hostOnly -and (Test-HostOnlySkipped)) { $reason = 'host-only: this check runs on the host gate after the card, not here' }
        elseif ($item.optional -and -not $IncludeTests) { $reason = 'optional (pass -IncludeTests)' }
        elseif ($item.reason -eq 'downstream' -and -not $IncludeDownstream) { $reason = 'downstream only (pass -IncludeDownstream)' }
        if ($reason) { $skipped.Add([pscustomobject]@{ item = $item; why = $reason }) } else { $selected.Add($item) }
    }
    [pscustomobject]@{ selected = @($selected); skipped = @($skipped) }
}

# One plan item through the shared runner; the check event names the changed files this command is evidence for.
function Invoke-VerificationCommand {
    param([Parameter(Mandatory)] $Item, [Parameter(Mandatory)] $RunSettings, [string[]] $Files)

    $root = Get-RepoRoot
    $workingDirectory = if ([IO.Path]::IsPathRooted($Item.workingDirectory)) { $Item.workingDirectory } else { Join-Path $root $Item.workingDirectory }
    $r = Invoke-RecordedCheck -Command $Item.command -WorkingDirectory $workingDirectory -RunSettings $RunSettings -Source verify -RepoRoot $root -Files $Files -Name $Item.name -FilesRoot $root
    [pscustomobject]@{
        name            = $Item.name
        operation       = $Item.operation
        command         = $Item.command
        scopes          = $Item.scopes
        exitCode        = $r.exitCode
        timedOut        = $r.timedOut
        passed          = $r.passed
        durationSeconds = $r.durationSeconds
        stdout          = $r.stdout
        stderr          = $r.stderr
    }
}

function Get-LastVerification {
    param([Parameter(Mandatory)] $Config)

    $root = Get-RepoRoot
    $runs = Join-Path $root $Config.run.runsDirectory
    if (-not (Test-Path $runs)) { return $null }
    $latest = Get-ChildItem $runs -Filter 'verification.json' -File -Recurse | Sort-Object FullName | Select-Object -Last 1
    if (-not $latest) { return $null }
    $run = Get-Content -Encoding UTF8 -Raw -LiteralPath $latest.FullName | ConvertFrom-Json
    $recorded = if ($run.PSObject.Properties['fingerprint']) { $run.fingerprint }
    $current = if ($recorded) { Get-ContentFingerprint -Root $root -Paths @($run.paths) }
    [pscustomobject]@{
        path     = ConvertTo-RelativePath $latest.FullName
        started  = if ($run.started -is [datetime]) { $run.started.ToUniversalTime().ToString('yyyy-MM-dd HH:mm') + ' UTC' } else { $run.started }
        head     = $(if ($run.PSObject.Properties['head']) { $run.head })
        passed   = if ($null -eq $run.passed -or @($run.results).Count -eq 0) { $null } else { [bool] $run.passed }
        evidence = if (-not $recorded -or -not $current) { 'unknown' } elseif ($recorded -eq $current) { 'fresh' } else { 'stale' }
        results  = @($run.results | ForEach-Object { [pscustomobject]@{ operation = $_.operation; command = $_.command; passed = [bool] $_.passed; seconds = $_.durationSeconds } })
        skipped  = @($run.skipped)
    }
}

function Invoke-VerificationPlan {
    param([Parameter(Mandatory)] $Plan, $Config, [string[]] $Paths, [switch] $IncludeDownstream, [switch] $IncludeTests, [switch] $Full)

    if (-not $Config) { $Config = Import-ScopeConfig }
    $partition = Select-VerificationCommands -Plan $Plan -IncludeDownstream:$IncludeDownstream -IncludeTests:$IncludeTests -Full:$Full

    $scopes = Get-Scopes -Config $Config
    $owners = @{}
    foreach ($p in @($Paths)) {
        $chain = @(Resolve-ScopeChain -Path $p -Scopes $scopes)
        if ($chain.Count) { foreach ($name in $chain[-1].verification) { $owners[$name] = @($owners[$name]) + $p } }
    }
    $results = foreach ($item in $partition.selected) {
        Write-Host "-> $($item.operation): $($item.command)  [$($item.workingDirectory)]" -ForegroundColor Cyan
        $result = Invoke-VerificationCommand -Item $item -RunSettings $Config.run -Files @($owners[$item.name] | Where-Object { $_ })
        $mark = if ($result.passed) { 'PASS' } else { 'FAIL' }
        Write-Host ("   {0} in {1}s" -f $mark, $result.durationSeconds)
        $result
    }

    $report = [pscustomobject]@{
        started = $null
        # Zero commands executed proves nothing: null, never true.
        passed  = if (@($results).Count -eq 0) { $null } else { @($results | Where-Object { -not $_.passed }).Count -eq 0 }
        # What the run is evidence for: the same paths with another fingerprint are other code.
        head        = (Invoke-Native { & git -C (Get-RepoRoot) rev-parse --short HEAD 2>$null })
        paths       = @($Paths)
        fingerprint = Get-ContentFingerprint -Root (Get-RepoRoot) -Paths $Paths
        agent       = Get-AgentIdentity
        results = @($results)
        skipped = @($partition.skipped | ForEach-Object { [pscustomobject]@{ command = $_.item.command; why = $_.why } })
    }
    $report.started = [datetime]::UtcNow.ToString('o')

    # The suffix keeps two sessions that finish in the same second from writing one file; the time prefix keeps the order.
    $run = "$([datetime]::UtcNow.ToString('yyyyMMddTHHmmssZ'))-$([guid]::NewGuid().ToString('N').Substring(0, 6))"
    $directory = Join-Path (Get-RepoRoot) (Join-Path $Config.run.runsDirectory $run)
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
    $reportPath = Join-Path $directory 'verification.json'
    Write-TextLines $reportPath ($report | ConvertTo-Json -Depth 8)
    $report | Add-Member -NotePropertyName reportPath -NotePropertyValue $reportPath -PassThru
}
