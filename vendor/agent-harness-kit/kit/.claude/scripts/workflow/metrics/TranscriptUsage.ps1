# Token usage, model and visible permission denials of one session, read from the runtime's transcript (Claude Code
# writes JSONL with message.usage on assistant entries). Only numbers and the model name are kept; no content.
# Read incrementally: the offset and running totals live next to the session baseline, so a Stop reads only new lines.

. "$PSScriptRoot/../platform/Portability.ps1"

function Get-ModelPrice {
    param($Prices, [string] $Model)
    if (-not $Prices -or -not $Model) { return $null }
    $best = $null
    foreach ($p in @($Prices.PSObject.Properties)) {
        if ($Model.StartsWith($p.Name, [StringComparison]::OrdinalIgnoreCase) -and (-not $best -or $p.Name.Length -gt $best.Name.Length)) { $best = $p }
    }
    if ($best) { $best.Value }
}

function Update-TranscriptUsage {
    param([Parameter(Mandatory)][string] $Transcript, [Parameter(Mandatory)][string] $StatePath)

    $state = if (Test-Path -LiteralPath $StatePath) { try { Read-TextFile $StatePath | ConvertFrom-Json } catch { $null } }
    if (-not $state -or $state.transcript -ne $Transcript) {
        $state = [pscustomobject]@{ transcript = $Transcript; offset = 0; denies = 0; model = $null; turns = 0
            done = [pscustomobject]@{ input = 0; output = 0; cacheRead = 0; cacheWrite = 0 }
            open = [pscustomobject]@{ id = ''; input = 0; output = 0; cacheRead = 0; cacheWrite = 0 } }
    }
    if ((Get-Item -LiteralPath $Transcript).Length -lt [int64]$state.offset) { $state.offset = 0 }
    $stream = [IO.File]::Open($Transcript, 'Open', 'Read', 'ReadWrite')
    try {
        $null = $stream.Seek([int64]$state.offset, 'Begin')
        $text = [IO.StreamReader]::new($stream, [Text.UTF8Encoding]::new($false)).ReadToEnd()
    }
    finally { $stream.Dispose() }
    # Only whole lines: a line still being written is read on the next Stop.
    $end = $text.LastIndexOf("`n")
    if ($end -ge 0) {
        $chunk = $text.Substring(0, $end + 1)
        $state.offset = [int64]$state.offset + [Text.Encoding]::UTF8.GetByteCount($chunk)
        foreach ($line in $chunk -split "`n") {
            if ($line.Contains('has been denied')) { $state.denies = [int]$state.denies + 1 }
            if (-not $line.Contains('"usage"')) { continue }
            $entry = try { $line | ConvertFrom-Json } catch { $null }
            $m = $entry.message
            if (-not $m -or -not $m.usage) { continue }
            # One reply is streamed as several entries with one id; the last carries its final usage.
            if ("$($m.id)" -ne "$($state.open.id)" -or -not $m.id) {
                foreach ($k in 'input', 'output', 'cacheRead', 'cacheWrite') { $state.done.$k = [int64]$state.done.$k + [int64]$state.open.$k }
                $state.turns = [int]$state.turns + 1
            }
            if ($m.model) { $state.model = "$($m.model)" }
            $state.open = [pscustomobject]@{ id = "$($m.id)"; input = [int64]$m.usage.input_tokens; output = [int64]$m.usage.output_tokens
                cacheRead = [int64]$m.usage.cache_read_input_tokens; cacheWrite = [int64]$m.usage.cache_creation_input_tokens }
        }
        Write-TextLines $StatePath ($state | ConvertTo-Json -Compress -Depth 4)
    }
    $total = [ordered]@{ model = $state.model; turns = [int]$state.turns; denies = [int]$state.denies }
    foreach ($k in 'input', 'output', 'cacheRead', 'cacheWrite') { $total[$k] = [int64]$state.done.$k + [int64]$state.open.$k }
    [pscustomobject]$total
}

# USD for the totals at the prices per million tokens in context.json `modelPrices` (longest model-name prefix wins);
# $null when no price is configured for the model.
function Get-UsageCost {
    param($Usage, $Prices)
    $p = Get-ModelPrice -Prices $Prices -Model $Usage.model
    if (-not $p) { return $null }
    [math]::Round(([double]$Usage.input * $p.input + [double]$Usage.output * $p.output + [double]$Usage.cacheRead * $p.cacheRead + [double]$Usage.cacheWrite * $p.cacheWrite) / 1e6, 4)
}
