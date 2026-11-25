# What differs between PowerShell 7 (.NET) and Windows PowerShell 5.1 (.NET Framework), kept in one place so every
# script runs under both. Text is UTF-8 without BOM either way: 5.1 would otherwise read ANSI, write a BOM, and turn
# Arabic in a hook's stdin or stdout into question marks.

$script:Utf8 = New-Object System.Text.UTF8Encoding $false

# Redirected streams only: setting the code page of an interactive console would outlive this process.
if ([Console]::IsInputRedirected) { try { [Console]::InputEncoding = $script:Utf8 } catch { } }
if ([Console]::IsOutputRedirected) { try { [Console]::OutputEncoding = $script:Utf8 } catch { } }

function Test-OnWindows { [IO.Path]::DirectorySeparatorChar -eq '\' }

function Read-TextFile([Parameter(Mandatory)][string] $Path) { [IO.File]::ReadAllText($Path, $script:Utf8) }

function Write-TextFile([Parameter(Mandatory)][string] $Path, [AllowEmptyString()][string] $Value) {
    [IO.File]::WriteAllText($Path, $Value, $script:Utf8)
}

# One LF after every line on every OS, so a file the bash port writes has the same bytes.
function Write-TextLines([Parameter(Mandatory)][string] $Path, [string[]] $Lines) {
    Write-TextFile $Path ((@($Lines) | ForEach-Object { "$_`n" }) -join '')
}

function Add-TextLine([Parameter(Mandatory)][string] $Path, [AllowEmptyString()][string] $Line) {
    [IO.File]::AppendAllText($Path, "$Line`n", $script:Utf8)
}

# [IO.Path]::GetFullPath(path, base) exists only on .NET Core.
function Get-FullPath([Parameter(Mandatory)][string] $Path, [string] $Base) {
    if ($Base -and -not [IO.Path]::IsPathRooted($Path)) { $Path = [IO.Path]::Combine($Base, $Path) }
    [IO.Path]::GetFullPath($Path)
}

# [IO.Path]::GetRelativePath exists only on .NET Core. Paths on another root come back absolute.
function Get-RelativePath([Parameter(Mandatory)][string] $From, [Parameter(Mandatory)][string] $To) {
    $a = @((Get-FullPath $From).TrimEnd('\', '/') -split '[\\/]')
    $b = @((Get-FullPath $To).TrimEnd('\', '/') -split '[\\/]')
    $comparison = if (Test-OnWindows) { [StringComparison]::OrdinalIgnoreCase } else { [StringComparison]::Ordinal }
    if (-not $a[0].Equals($b[0], $comparison)) { return (Get-FullPath $To) }
    $same = 0
    while ($same -lt $a.Count -and $same -lt $b.Count -and $a[$same].Equals($b[$same], $comparison)) { $same++ }
    $parts = @(@('..') * ($a.Count - $same)) + @($b | Select-Object -Skip $same)
    if ($parts.Count -eq 0) { return '.' }
    $parts -join [IO.Path]::DirectorySeparatorChar
}

function Get-Sha256Hex([Parameter(Mandatory)][AllowEmptyString()][string] $Text) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { ([BitConverter]::ToString($sha.ComputeHash($script:Utf8.GetBytes($Text))) -replace '-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
}

# File.Move with overwrite exists only on .NET Core; File.Replace is the Framework's atomic swap.
function Move-FileReplacing([Parameter(Mandatory)][string] $From, [Parameter(Mandatory)][string] $To) {
    if ($PSVersionTable.PSVersion.Major -ge 6) { [IO.File]::Move($From, $To, $true) }
    elseif ([IO.File]::Exists($To)) { [IO.File]::Replace($From, $To, [NullString]::Value) }
    else { [IO.File]::Move($From, $To) }
}

# The target of a symbolic link or junction, or $null: LinkTarget is 7.1+, 5.1 exposes Target.
function Get-LinkTarget([Parameter(Mandatory)] $Item) {
    if ($Item.PSObject.Properties['LinkTarget']) { return $Item.LinkTarget }
    if ($Item.PSObject.Properties['LinkType'] -and $Item.LinkType) { return @($Item.Target)[0] }
    $null
}

# 5.1 turns a native command's stderr into a terminating error under ErrorActionPreference Stop once it is redirected;
# the exit code is what callers check.
# The block runs in this function's scope, so the parameter must not share a name with a caller's variable.
function Invoke-Native([Parameter(Mandatory)][scriptblock] $NativeCall) {
    $ErrorActionPreference = 'Continue'
    & $NativeCall
}

# The PowerShell running this script, so child commands run under the same one (pwsh or powershell.exe).
function Get-PowerShellPath { [Diagnostics.Process]::GetCurrentProcess().MainModule.FileName }

# Process.Kill(entireProcessTree) exists only on .NET Core; 5.1 runs on Windows, where taskkill does the same.
function Stop-ProcessTree([Parameter(Mandatory)] $Process) {
    if ($PSVersionTable.PSVersion.Major -ge 6) { $Process.Kill($true) }
    else { Invoke-Native { & taskkill.exe /T /F /PID $Process.Id *> $null } }
}

# JSON with the same bytes under both PowerShells (and the bash port): 5.1's ConvertTo-Json escapes <>&' and indents
# differently. Same shape as PowerShell 7's output, for the index digest, hook answers and -Json output alike.
function ConvertTo-StableJson {
    param($Value, [switch] $Compress, [int] $Level = 0)

    $pad = if ($Compress) { '' } else { "`n" + ('  ' * ($Level + 1)) }
    $end = if ($Compress) { '' } else { "`n" + ('  ' * $Level) }
    $colon = if ($Compress) { ':' } else { ': ' }
    if ($null -eq $Value) { return 'null' }
    if ($Value -is [bool]) { return $(if ($Value) { 'true' } else { 'false' }) }
    if ($Value -is [string] -or $Value -is [char]) {
        $s = "$Value" -replace '\\', '\\' -replace '"', '\"' -replace "`n", '\n' -replace "`r", '\r' -replace "`t", '\t'
        $s = [regex]::Replace($s, '[\x00-\x1f]', { param($m) '\u{0:x4}' -f [int][char]$m.Value })
        return '"' + $s + '"'
    }
    if ($Value -is [double] -or $Value -is [single] -or $Value -is [decimal]) {
        $text = ([decimal]$Value).ToString([Globalization.CultureInfo]::InvariantCulture)
        if ($Value -is [double] -and $text -notmatch '[.eE]') { $text += '.0' }
        return $text
    }
    if ($Value -is [enum]) { return ([IConvertible]$Value).ToInt64($null).ToString([Globalization.CultureInfo]::InvariantCulture) }
    if ($Value -is [datetime] -or $Value -is [DateTimeOffset]) { return '"' + $Value.ToString('o', [Globalization.CultureInfo]::InvariantCulture) + '"' }
    if ($Value -is [byte] -or $Value -is [int16] -or $Value -is [int] -or $Value -is [long] -or $Value -is [uint16] -or $Value -is [uint32] -or $Value -is [uint64] -or $Value -is [sbyte]) {
        return ([IFormattable]$Value).ToString($null, [Globalization.CultureInfo]::InvariantCulture)
    }
    $pairs = $null
    if ($Value -is [Collections.IDictionary]) { $pairs = @($Value.Keys | ForEach-Object { , @("$_", $Value[$_]) }) }
    elseif ($Value -is [Management.Automation.PSCustomObject]) { $pairs = @($Value.PSObject.Properties | ForEach-Object { , @($_.Name, $_.Value) }) }
    if ($null -ne $pairs) {
        if ($pairs.Count -eq 0) { return '{}' }
        $items = foreach ($p in $pairs) { (ConvertTo-StableJson $p[0]) + $colon + (ConvertTo-StableJson $p[1] -Compress:$Compress -Level ($Level + 1)) }
        return '{' + $pad + ($items -join (',' + $pad)) + $end + '}'
    }
    if ($Value -is [Collections.IEnumerable]) {
        $items = @(foreach ($v in $Value) { ConvertTo-StableJson $v -Compress:$Compress -Level ($Level + 1) })
        if ($items.Count -eq 0) { return '[]' }
        return '[' + $pad + ($items -join (',' + $pad)) + $end + ']'
    }
    ConvertTo-StableJson "$Value"
}
