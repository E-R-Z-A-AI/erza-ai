# A lesson or a rule an agent wants kept is a proposal until the owner accepts it: one file in
# .agents/proposals/inbox/, at most five lines, with the session that wrote it. Accepting or rejecting moves the file
# to accepted/ or rejected/ and records the decision; applying an accepted lesson to a doc is the owner's edit.

. "$PSScriptRoot/../platform/Portability.ps1"
. "$PSScriptRoot/../metrics/MetricsLog.ps1"

$script:ProposalMaxLines = 5

function Get-ProposalsRoot {
    param([Parameter(Mandatory)][string] $RepoRoot)
    Join-Path $RepoRoot '.agents/proposals'
}

function New-Proposal {
    param([Parameter(Mandatory)][string] $RepoRoot, [Parameter(Mandatory)][string] $Text, [string] $Session)
    $lines = @($Text -split '\r?\n' | ForEach-Object { $_.TrimEnd() } | Where-Object { $_ })
    if ($lines.Count -eq 0) { throw 'propose needs the lesson or rule as text' }
    if ($lines.Count -gt $script:ProposalMaxLines) { throw "a proposal is at most $script:ProposalMaxLines lines; this one has $($lines.Count). Say the rule, its reason and where it applies, nothing more." }
    if (-not $Session) { $Session = if ($env:HARNESS_SESSION) { $env:HARNESS_SESSION } else { 'unknown' } }
    $now = [DateTime]::UtcNow
    $slug = (($lines[0].ToLowerInvariant() -replace '[^a-z0-9]+', '-').Trim('-'))
    if ($slug.Length -gt 40) { $slug = $slug.Substring(0, 40).Trim('-') }
    if (-not $slug) { $slug = 'proposal' }
    $inbox = Join-Path (Get-ProposalsRoot $RepoRoot) 'inbox'
    New-Item -ItemType Directory -Path $inbox -Force | Out-Null
    $name = "$($now.ToString('yyyyMMddTHHmmss'))-$slug.md"
    $body = @('---', "session: $Session", "created: $($now.ToString('yyyy-MM-ddTHH:mm:ssZ'))", "tool: $(Get-MetricTool)", 'status: proposed', '---') + $lines
    Write-TextLines (Join-Path $inbox $name) $body
    Add-MetricEvent -RepoRoot $RepoRoot -Hook proposal -Decision created -Session $Session -Paths @(".agents/proposals/inbox/$name") -Extra @{ lines = $lines.Count }
    [pscustomobject]@{ file = ".agents/proposals/inbox/$name"; session = $Session }
}

function Get-Proposals {
    param([Parameter(Mandatory)][string] $RepoRoot)
    $root = Get-ProposalsRoot $RepoRoot
    @(foreach ($state in 'inbox', 'accepted', 'rejected') {
            $dir = Join-Path $root $state
            if (-not (Test-Path $dir)) { continue }
            Get-ChildItem $dir -Filter '*.md' -File | Sort-Object Name | ForEach-Object {
                $text = Read-TextFile $_.FullName
                $first = @(($text -replace '(?s)^---.*?---\r?\n', '') -split '\r?\n' | Where-Object { $_ }) | Select-Object -First 1
                [pscustomobject]@{ state = $state; file = ".agents/proposals/$state/$($_.Name)"; first = $first }
            }
        })
}

function Set-ProposalDecision {
    param([Parameter(Mandatory)][string] $RepoRoot, [Parameter(Mandatory)][string] $Name, [Parameter(Mandatory)][ValidateSet('accepted', 'rejected')][string] $Decision)
    $inbox = Join-Path (Get-ProposalsRoot $RepoRoot) 'inbox'
    $leaf = Split-Path -Leaf $Name
    $from = Join-Path $inbox $leaf
    if (-not (Test-Path -LiteralPath $from)) { throw "no proposal '$leaf' in .agents/proposals/inbox/" }
    $to = Join-Path (Get-ProposalsRoot $RepoRoot) $Decision
    New-Item -ItemType Directory -Path $to -Force | Out-Null
    $text = (Read-TextFile $from) -replace '(?m)^status: proposed$', "status: $Decision $([DateTime]::UtcNow.ToString('yyyy-MM-dd'))"
    Write-TextFile (Join-Path $to $leaf) $text
    Remove-Item -LiteralPath $from
    $session = if ($text -match '(?m)^session: (.+)$') { $Matches[1].Trim() } else { $null }
    Add-MetricEvent -RepoRoot $RepoRoot -Hook proposal -Decision $Decision -Session $session -Paths @(".agents/proposals/$Decision/$leaf")
    [pscustomobject]@{ file = ".agents/proposals/$Decision/$leaf"; decision = $Decision }
}
