# The generated index and its freshness digest.
#
# The digest covers STRUCTURE only - the scope set, the project-reference edges, and which knowledge
# files exist. Line counts are recorded but deliberately kept out of it: if editing any doc marked the
# index stale, the signal would fire on every commit and stop meaning anything. What must be caught is
# a module appearing, a reference being added, or a knowledge file arriving or vanishing.

$ErrorActionPreference = 'Stop'

. "$PSScriptRoot/../scopes/ProjectGraph.ps1"
. "$PSScriptRoot/../coordination/SharedState.ps1"

function Get-KnowledgeFiles {
    param([Parameter(Mandatory)] $Config)

    $root = Get-RepoRoot
    $knowledgeRoot = Join-Path $root $Config.knowledge.root
    if (-not (Test-Path $knowledgeRoot)) { return @() }
    $excluded = @($Config.knowledge.excludePaths)
    # Tracked (or staged) files only: the index is committed and describes the repository, so a draft or a private
    # folder on one machine must not enter it or flip check-index for everyone else.
    $tracked = [System.Collections.Generic.HashSet[string]]::new([string[]]@(& git -C $root ls-files -- $Config.knowledge.root), [System.StringComparer]::OrdinalIgnoreCase)
    Get-ChildItem -Path $knowledgeRoot -Filter '*.md' -File -Recurse | ForEach-Object {
        $relative = ConvertTo-RelativePath $_.FullName
        if (-not $tracked.Contains($relative)) { return }
        if ($excluded | Where-Object { $_ -and $relative.StartsWith($_) }) { return }
        [pscustomobject]@{ path = $relative; lines = @(Get-Content -Encoding UTF8 -LiteralPath $_.FullName).Count }
    } | Sort-Object path
}

# "Reachable or deleted", applied transitively: a file is reachable when an
# entry document names it, or when something already reachable does. Templated links such as
# `modules/{name}.md` are matched as patterns - otherwise every per-module doc would read as orphaned.
function Get-ReachableKnowledge {
    param([Parameter(Mandatory)] $Config, [Parameter(Mandatory)] $Files)

    $root = Get-RepoRoot
    $prefix = $Config.knowledge.root.TrimEnd('/') + '/'
    $reachable = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
    $queue = [System.Collections.Generic.Queue[string]]::new()

    foreach ($entry in @($Config.knowledge.entryDocuments)) {
        if ($reachable.Add($entry)) { $queue.Enqueue($entry) }
    }

    # A file named once in a session note is not "reachable" in the rule-3 sense, and treating it as
    # such makes the answer flip with every handover. Transient docs are reachable; their links are not.
    $transient = @($Config.knowledge.transientDocuments)

    while ($queue.Count -gt 0) {
        $current = $queue.Dequeue()
        if ($transient -contains $current) { continue }
        $full = Join-Path $root $current
        if (-not (Test-Path $full)) { continue }
        $text = Get-Content -Encoding UTF8 -Raw -LiteralPath $full

        $patterns = foreach ($match in [regex]::Matches($text, '[A-Za-z0-9_{}\-/\.]+\.md')) {
            $token = $match.Value -replace '^\.agents/', ''
            # Regex.Escape escapes the opening brace but not the closing one, so the placeholder
            # arrives as `\{name}` - matching only `\{name\}` here silently orphans every module doc.
            [regex]::Escape($token) -replace '\\\{[a-zA-Z]+\\?\}', '[A-Za-z0-9._-]+'
        }
        $patterns = @($patterns | Sort-Object -Unique)
        if ($patterns.Count -eq 0) { continue }
        $combined = '(?i)^(' + ($patterns -join '|') + ')$'

        # A nested lane links its own files relative to itself (`references/tracing.md`), which matches
        # neither the tree-relative path nor the bare leaf - without this every skill reference orphans.
        $currentDirectory = (Split-Path -Parent ($current -replace "^$([regex]::Escape($prefix))", '')).Replace([char]92, [char]47)
        $combinedLocal = if ($currentDirectory) {
            '(?i)^' + [regex]::Escape($currentDirectory + '/') + '(' + ($patterns -join '|') + ')$'
        }
        else { $null }

        foreach ($file in $Files) {
            if ($reachable.Contains($file.path)) { continue }
            $relative = $file.path -replace "^$([regex]::Escape($prefix))", ''
            if ($relative -match $combined -or (Split-Path -Leaf $file.path) -match $combined -or
                ($combinedLocal -and $relative -match $combinedLocal)) {
                [void] $reachable.Add($file.path)
                $queue.Enqueue($file.path)
            }
        }
    }
    # A transient directory (one handoff entry per stream) is reachable as a whole; its files are never followed.
    foreach ($dir in @($transient | Where-Object { $_.EndsWith('/') })) {
        foreach ($file in $Files) { if ($file.path.StartsWith($dir)) { [void] $reachable.Add($file.path) } }
    }
    $reachable
}

function Build-IndexModel {
    param($Config)

    if (-not $Config) { $Config = Import-ScopeConfig }
    $scopes = Get-Scopes -Config $Config
    $graph = Get-ProjectEdges -Config $Config -Scopes $scopes
    $files = @(Get-KnowledgeFiles -Config $Config)
    $reachable = Get-ReachableKnowledge -Config $Config -Files $files

    $knowledge = foreach ($file in $files) {
        [pscustomobject]@{ path = $file.path; lines = $file.lines; reachable = $reachable.Contains($file.path) }
    }

    $source = [pscustomobject]@{
        scopes = @($scopes | ForEach-Object {
                [pscustomobject]@{
                    id = $_.id; kind = $_.kind; parent = $_.parent; paths = $_.paths
                    context = $_.context; verification = $_.verification; dependsOn = $_.dependsOn
                    entryFiles = @($_.entryFiles)
                }
            })
        edges           = @($graph.edges)
        knowledgeFiles  = @($files | ForEach-Object { $_.path })
        unownedProjects = @($graph.unownedProjects)
    }

    [pscustomobject]@{
        schemaVersion   = 1
        sourceDigest    = Get-SourceDigest -Source $source
        scopes          = $source.scopes
        edges           = $source.edges
        unownedProjects = $source.unownedProjects
        knowledge       = @($knowledge)
    }
}

function Get-SourceDigest {
    param([Parameter(Mandatory)] $Source)

    Get-Sha256Hex (ConvertTo-StableJson $Source -Compress)
}

function Write-KnowledgeIndex {
    param($Config)

    if (-not $Config) { $Config = Import-ScopeConfig }
    $model = Build-IndexModel -Config $Config
    $path = Join-Path (Get-RepoRoot) $Config.knowledge.indexPath
    # Atomic, so a session reading the index while another rebuilds it never parses half a file. No lock: the index is
    # a pure function of the tree, so two rebuilds of one tree write the same bytes and either may win.
    Write-AtomicFile -Path $path -Value (ConvertTo-StableJson $model)
    [pscustomobject]@{ path = ConvertTo-RelativePath $path; model = $model }
}

function Test-KnowledgeIndex {
    param($Config)

    if (-not $Config) { $Config = Import-ScopeConfig }
    $path = Join-Path (Get-RepoRoot) $Config.knowledge.indexPath
    if (-not (Test-Path $path)) { return 'Generated index is missing - run: workflow.ps1 build-index' }
    try {
        $stored = Get-Content -Encoding UTF8 -Raw -LiteralPath $path | ConvertFrom-Json
    }
    catch {
        return "Generated index is unreadable: $($_.Exception.Message)"
    }
    $current = Build-IndexModel -Config $Config
    if ($stored.sourceDigest -ne $current.sourceDigest) {
        return 'Generated index is stale - run: workflow.ps1 build-index'
    }
    $null
}
