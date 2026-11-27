# One way to run a check, for verify, tasks accept, the claim baseline and tasks check -Execute: the command runs in a
# fresh PowerShell under a timeout, and a "check" event records command, exit code, duration, time and the blob of
# every file it is evidence for. The completion gate trusts only these records; a command run by hand leaves none.

. "$PSScriptRoot/../metrics/MetricsLog.ps1"
. "$PSScriptRoot/../evidence/Fingerprint.ps1"

# ERZA sets HARNESS_ISOLATED inside its container, which has no Docker: host-only checks wait for the host gate.
function Test-HostOnlySkipped { $env:HARNESS_ISOLATED -eq '1' }

function Invoke-RecordedCheck {
    param(
        [Parameter(Mandatory)][string] $Command,
        [Parameter(Mandatory)][string] $WorkingDirectory,
        [Parameter(Mandatory)] $RunSettings,
        [Parameter(Mandatory)][string] $Source,
        [Parameter(Mandatory)][string] $RepoRoot,
        [string[]] $Files,
        [string] $Name,
        [string] $FilesRoot
    )

    $outFile = [System.IO.Path]::GetTempFileName()
    $errFile = [System.IO.Path]::GetTempFileName()
    $started = [datetime]::UtcNow
    $timedOut = $false
    try {
        $process = Start-Process -FilePath (Get-PowerShellPath) -PassThru -NoNewWindow -WorkingDirectory $WorkingDirectory `
            -ArgumentList '-NoProfile', '-Command', $Command `
            -RedirectStandardOutput $outFile -RedirectStandardError $errFile
        # 5.1 reports no ExitCode unless the handle was opened while the process ran.
        $null = $process.Handle
        if (-not $process.WaitForExit($RunSettings.commandTimeoutSeconds * 1000)) {
            $timedOut = $true
            Stop-ProcessTree $process
            $process.WaitForExit()
        }
        $exitCode = $process.ExitCode
    }
    finally {
        $stdout = if (Test-Path $outFile) { Get-Content -Encoding UTF8 -Raw -LiteralPath $outFile } else { '' }
        $stderr = if (Test-Path $errFile) { Get-Content -Encoding UTF8 -Raw -LiteralPath $errFile } else { '' }
        Remove-Item -LiteralPath $outFile, $errFile -ErrorAction SilentlyContinue
    }
    $seconds = [math]::Round(([datetime]::UtcNow - $started).TotalSeconds, 2)
    $passed = (-not $timedOut) -and $exitCode -eq 0
    if (-not $FilesRoot) { $FilesRoot = $WorkingDirectory }
    $blobs = if (@($Files).Count) { Get-PathBlobs -Root $FilesRoot -Paths $Files } else { @() }
    $root = ($RepoRoot -replace '\\', '/').TrimEnd('/')
    $base = ($FilesRoot -replace '\\', '/').TrimEnd('/')
    $cwd = ($WorkingDirectory -replace '\\', '/').TrimEnd('/')
    Add-MetricEvent -RepoRoot $RepoRoot -Hook check -Decision $(if ($timedOut) { 'timeout' } elseif ($passed) { 'passed' } else { 'failed' }) -Extra @{
        source = $Source; name = $Name; command = $Command; exit = $exitCode; seconds = $seconds
        base = $(if ($base -ieq $root) { '.' } else { $base }); cwd = $(if ($cwd -ieq $root) { '.' } else { $cwd }); files = @($blobs)
    }
    $limit = $RunSettings.maxOutputCharacters
    [pscustomobject]@{
        command         = $Command
        exitCode        = $exitCode
        timedOut        = $timedOut
        passed          = $passed
        durationSeconds = $seconds
        stdout          = if ($stdout) { $stdout.Substring([math]::Max(0, $stdout.Length - $limit)) } else { '' }
        stderr          = if ($stderr) { $stderr.Substring([math]::Max(0, $stderr.Length - $limit)) } else { '' }
    }
}
