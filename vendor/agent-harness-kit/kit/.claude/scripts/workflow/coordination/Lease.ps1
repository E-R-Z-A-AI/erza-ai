# A lease: a file created exclusively (create-new fails if it exists, on every OS) that names its holder and the
# moment it expires. Task claims are long leases; locks are short ones that a second caller waits on. Nothing wedges:
# an expired lease, or one left unreadable longer than a write takes, is broken by whoever needs it next.

. "$PSScriptRoot/SharedState.ps1"
. "$PSScriptRoot/AgentIdentity.ps1"

$script:UnreadableLeaseSeconds = 60

function New-LeaseRecord {
    param([Parameter(Mandatory)][int] $Seconds, $Data, $Identity)
    $now = [DateTimeOffset]::UtcNow
    [pscustomobject]@{
        token    = [guid]::NewGuid().ToString('N')
        owner    = $(if ($Identity) { $Identity } else { Get-AgentIdentity })
        acquired = $now.ToUnixTimeSeconds()
        # Rounded up: truncating would end a lease taken late in a second almost at once.
        expires  = [long][math]::Ceiling($now.AddSeconds($Seconds).ToUnixTimeMilliseconds() / 1000)
        data     = $Data
    }
}

# $null when there is no lease; an unreadable one (a holder that died mid-write, or is writing now) comes back with
# `unreadable`, expired once it is older than any write takes.
function Read-Lease {
    param([Parameter(Mandatory)][string] $Path)
    if (-not (Test-Path -LiteralPath $Path)) { return $null }
    try {
        $lease = Get-Content -Encoding UTF8 -Raw -LiteralPath $Path -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
        if (-not $lease.token) { throw 'no token' }
        $lease | Add-Member -NotePropertyName expired -NotePropertyValue ([DateTimeOffset]::UtcNow.ToUnixTimeSeconds() -ge [long]$lease.expires) -Force -PassThru
    }
    catch {
        $age = try { ([datetime]::UtcNow - (Get-Item -LiteralPath $Path -ErrorAction Stop).LastWriteTimeUtc).TotalSeconds } catch { 0 }
        [pscustomobject]@{ token = $null; unreadable = $true; expired = $age -gt $script:UnreadableLeaseSeconds; owner = $null; expires = 0; data = $null }
    }
}

# True when this call created the lease file; false when one is already there.
function New-LeaseFile {
    param([Parameter(Mandatory)][string] $Path, [Parameter(Mandatory)] $Record)
    $dir = Split-Path -Parent $Path
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    try { $stream = [IO.File]::Open($Path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None) }
    catch [IO.IOException] { if (Test-Path -LiteralPath $Path) { return $false }; throw }
    try {
        $bytes = $script:Utf8.GetBytes(($Record | ConvertTo-Json -Depth 6 -Compress))
        $stream.Write($bytes, 0, $bytes.Length)
    }
    finally { $stream.Dispose() }
    $true
}

# Moves an expired lease aside so that exactly one breaker wins the rename; the loser sees the file gone and retries.
# shortcut: a fresh lease created between the read and the rename is moved back only if its place is still free;
# upgrade to OS file locks if many agents ever contend for one lease within a second.
function Remove-ExpiredLease {
    param([Parameter(Mandatory)][string] $Path, $Seen)
    $aside = "$Path.$([guid]::NewGuid().ToString('N')).broken"
    try { [IO.File]::Move($Path, $aside) } catch { return }
    $moved = Read-Lease -Path $aside
    if ($Seen -and $moved.token -and $moved.token -ne $Seen.token -and -not $moved.expired) {
        try { [IO.File]::Move($aside, $Path); return } catch { }
    }
    Remove-Item -LiteralPath $aside -ErrorAction SilentlyContinue
}

# The holder's own release; another holder's lease, or one that has since been replaced, stays.
function Remove-Lease {
    param([Parameter(Mandatory)][string] $Path, [Parameter(Mandatory)][string] $Token)
    $lease = Read-Lease -Path $Path
    if ($lease -and $lease.token -eq $Token) { Remove-Item -LiteralPath $Path -ErrorAction SilentlyContinue }
}

# Takes the named lock for this checkout, waiting up to $WaitSeconds for another holder; Exit-Lock gives it back. The
# lock expires after $Seconds even if its holder dies, so a crash costs one lease period, never a wedged repository.
function Enter-Lock {
    param([Parameter(Mandatory)][string] $RepoRoot, [Parameter(Mandatory)][string] $Name, [int] $Seconds = 300, [int] $WaitSeconds = 30)

    $rootKey = (Get-Sha256Hex $RepoRoot.ToLowerInvariant()).Substring(0, 12)
    $path = Join-Path (Get-SharedStateDirectory -RepoRoot $RepoRoot) "locks/$($Name -replace '[^A-Za-z0-9_.-]', '_')-$rootKey.lock"
    $record = New-LeaseRecord -Seconds $Seconds -Data @{ lock = $Name; root = $RepoRoot }
    $deadline = [datetime]::UtcNow.AddSeconds($WaitSeconds)
    while (-not (New-LeaseFile -Path $path -Record $record)) {
        $held = Read-Lease -Path $path
        if (-not $held) { continue }
        if ($held.expired) { Remove-ExpiredLease -Path $path -Seen $held; continue }
        if ([datetime]::UtcNow -ge $deadline) {
            $until = if ($held.expires) { [DateTimeOffset]::FromUnixTimeSeconds([long]$held.expires).ToString('u') } else { 'a moment from now' }
            throw "'$Name' is already running in this checkout, by $(Format-AgentIdentity $held.owner), until $until at the latest; wait for it, or let its lease expire"
        }
        Start-Sleep -Milliseconds 250
    }
    [pscustomobject]@{ path = $path; token = $record.token }
}

function Exit-Lock {
    param($Lock)
    if ($Lock) { Remove-Lease -Path $Lock.path -Token $Lock.token }
}
