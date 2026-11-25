# workflow drift: which docs the repository names may no longer match its code, for a person to judge. A scope's
# `docs` in scopes.json is compared with the commits under its paths in the period; the named docs and AGENTS.md are
# searched for repository paths that no longer exist. Findings go to .agents/proposals/inbox/; no doc is edited.

. "$PSScriptRoot/../scopes/ScopeModel.ps1"
. "$PSScriptRoot/../scopes/PathAliases.ps1"
. "$PSScriptRoot/../metrics/MetricsLog.ps1"

function Get-LastCommitTime {
    param([Parameter(Mandatory)][string] $Root, [string] $Since, [Parameter(Mandatory)][string[]] $Paths)
    $gitArgs = @('-C', $Root, 'log', '-1', '--format=%H %cI')
    if ($Since) { $gitArgs += "--since=$Since" }
    $line = "$(Invoke-Native { & git @gitArgs -- @Paths 2>$null })".Trim()
    if (-not $line) { return $null }
    $parts = $line -split ' ', 2
    [pscustomobject]@{ sha = $parts[0].Substring(0, 9); full = $parts[0]; time = [datetimeoffset]::Parse($parts[1]) }
}

# Backticked tokens that look like repository paths (a slash, or a dotted file name) and do not exist. A token that
# starts with @ or ~ is checked only when it is one of this repository's own aliases (tsconfig paths, workspace packages).
function Find-MissingPathMentions {
    param([Parameter(Mandatory)][string] $Root, [Parameter(Mandatory)][string] $Doc, $AliasConfigs = @(), $PackageDirs = @{})
    $full = Join-Path $Root $Doc
    if (-not (Test-Path -LiteralPath $full -PathType Leaf)) { return @() }
    $lines = @((Read-TextFile $full) -split '\r?\n')
    for ($i = 0; $i -lt $lines.Count; $i++) {
        foreach ($m in [regex]::Matches($lines[$i], '`([@~]?[A-Za-z0-9_.\-]+(?:/[A-Za-z0-9_.\-]+)+/?|[A-Za-z0-9_\-]+\.[A-Za-z0-9]{1,6})`')) {
            $token = $m.Groups[1].Value
            if ($token -match '^[@~]') {
                $targets = @(Resolve-AliasToken -Root $Root -Token $token -Configs $AliasConfigs -PackageDirs $PackageDirs)
                if ($targets.Count -gt 0 -and -not @($targets | Where-Object { Test-ImportTargetExists -Root $Root -Relative $_.TrimEnd('/') }).Count) {
                    [pscustomobject]@{ doc = $Doc; line = $i + 1; path = $token }
                }
                continue
            }
            if ($token -match '[{}<>*]' -or $token -match '^\.\.?/' -or $token -match '^[a-z]+://' -or $token -match '^\d') { continue }
            if (-not $token.Contains('/') -and -not (Test-Path -LiteralPath (Join-Path $Root $token))) { continue }
            if (-not (Test-Path -LiteralPath (Join-Path $Root $token.TrimEnd('/')))) {
                [pscustomobject]@{ doc = $Doc; line = $i + 1; path = $token }
            }
        }
    }
}

function Invoke-DriftReport {
    param([Parameter(Mandatory)] $Config, [string] $Since = '7 days ago')

    $root = Get-RepoRoot
    $missingDocs = [System.Collections.Generic.List[string]]::new()
    $staleDocs = [System.Collections.Generic.List[string]]::new()
    $staleReferences = [System.Collections.Generic.List[string]]::new()
    # One entry per doc, however many scopes name it: the finding counts once and lists every scope.
    $byDoc = [ordered]@{}
    foreach ($scope in @($Config.scopes)) {
        $paths = @(ConvertTo-StringArray $scope.paths)
        foreach ($d in @(ConvertTo-StringArray $scope.docs)) {
            if (-not $byDoc.Contains($d)) { $byDoc[$d] = [pscustomobject]@{ scopes = [System.Collections.Generic.List[string]]::new(); paths = [System.Collections.Generic.List[string]]::new() } }
            $byDoc[$d].scopes.Add($scope.id)
            foreach ($p in $paths) { if (-not $byDoc[$d].paths.Contains($p)) { $byDoc[$d].paths.Add($p) } }
        }
    }
    foreach ($d in $byDoc.Keys) {
        $entry = $byDoc[$d]
        $by = ($entry.scopes | ForEach-Object { "``$_``" }) -join ', '
        if (-not (Test-Path -LiteralPath (Join-Path $root $d))) {
            if ($entry.paths.Count -gt 0 -and (Get-LastCommitTime -Root $root -Since $Since -Paths @($entry.paths))) { $missingDocs.Add("``$d`` is named by scope $by and does not exist.") }
            continue
        }
        if ($entry.paths.Count -eq 0) { continue }
        $paths = @($entry.paths)
        $code = Get-LastCommitTime -Root $root -Since $Since -Paths $paths
        if (-not $code) { continue }
        $doc = Get-LastCommitTime -Root $root -Paths @($d)
        # Ordered by history, not by clock: two commits in the same second have equal times.
        $behind = -not $doc
        if ($doc -and $doc.full -ne $code.full) {
            $null = Invoke-Native { & git -C $root merge-base --is-ancestor $doc.full $code.full 2>$null }
            $behind = $LASTEXITCODE -eq 0
        }
        if ($behind) {
            $count = @(Invoke-Native { & git -C $root log --format=%H "--since=$Since" -- @paths 2>$null }).Count
            $staleDocs.Add("``$d`` (scope $by) last changed $(if ($doc) { "$($doc.time.ToString('yyyy-MM-dd')) in $($doc.sha)" } else { 'never' }); its code changed in $count commit(s) since $Since, last $($code.time.ToString('yyyy-MM-dd')) in $($code.sha).")
        }
    }
    $tracked = @(Get-TrackedFiles)
    $aliasConfigs = @(Get-PathAliasConfigs -Root $root -Files $tracked)
    $packageDirs = Get-WorkspacePackageDirs -Root $root -Files $tracked
    foreach ($d in @('AGENTS.md') + @($byDoc.Keys)) {
        foreach ($group in @(Find-MissingPathMentions -Root $root -Doc $d -AliasConfigs $aliasConfigs -PackageDirs $packageDirs | Group-Object path)) {
            $lines = @($group.Group | ForEach-Object { $_.line } | Select-Object -Unique)
            $staleReferences.Add("``${d}:$($lines[0])`` names ``$($group.Name)``, which does not exist$(if ($lines.Count -gt 1) { " (also on line $(($lines | Select-Object -Skip 1) -join ', '))" }).")
        }
    }
    $findings = @($staleDocs) + @($missingDocs) + @($staleReferences)

    $inbox = Join-Path $root '.agents/proposals/inbox'
    $stamp = (Get-Date).ToString('yyyy-MM-dd')
    $file = Join-Path $inbox "drift-$stamp.md"
    $written = $null
    if ($findings.Count) {
        New-Item -ItemType Directory -Path $inbox -Force | Out-Null
        $body = @("# Drift report $stamp", '', "Written by ``workflow drift -Since '$Since'``. Each line is a doc that may no longer match the code; a person decides whether it does and edits the doc. Nothing was changed.")
        foreach ($section in @(@('Docs behind their code', $staleDocs), @('Named docs that do not exist', $missingDocs), @('Stale references: paths a doc names that do not exist', $staleReferences))) {
            if ($section[1].Count) { $body += @('', "## $($section[0]) ($($section[1].Count))", ''); $body += @($section[1] | ForEach-Object { "- $_" }) }
        }
        Write-TextLines $file $body
        $written = ConvertTo-RelativePath $file
    }
    Add-MetricEvent -RepoRoot $root -Hook drift -Decision $(if ($findings.Count) { 'findings' } else { 'clean' }) -Extra @{ findings = $findings.Count; staleDocs = $staleDocs.Count; missingDocs = $missingDocs.Count; staleReferences = $staleReferences.Count; since = $Since; docs = $byDoc.Count }
    [pscustomobject]@{ since = $Since; docs = @($byDoc.Keys); staleDocs = @($staleDocs); missingDocs = @($missingDocs); staleReferences = @($staleReferences); findings = $findings; written = $written }
}
