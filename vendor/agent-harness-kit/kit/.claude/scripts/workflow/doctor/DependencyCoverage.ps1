# What is true about scope-to-scope edges: which manifest readers ran and what each found, how many edges are hand-kept
# in dependsOn, and, when neither reaches two scopes, which stacks were seen that no reader covers.

$script:StacksWithoutReader = [ordered]@{
    '\.(cs|fs|vb)proj$'                    = '.NET (read once projectGraph.enabled and csprojGlobs are set)'
    '^package\.json$'                      = 'JS without a workspace'
    '^pom\.xml$'                           = 'Maven'
    '^(settings|build)\.gradle(\.kts)?$'   = 'Gradle'
    '^(setup\.py|requirements[^/]*\.txt)$' = 'Python without pyproject.toml'
    '^Gemfile$'                            = 'Ruby'
    '^composer\.json$'                     = 'PHP'
    '^Package\.swift$'                     = 'Swift'
    '^mix\.exs$'                           = 'Elixir'
    '^build\.sbt$'                         = 'sbt'
    '^CMakeLists\.txt$'                    = 'CMake'
}

function Get-StacksWithoutReader([string[]] $TrackedFiles) {
    $leaves = @($TrackedFiles | ForEach-Object { ($_ -split '/')[-1] } | Sort-Object -Unique)
    @($script:StacksWithoutReader.Keys | Where-Object { $pattern = $_; @($leaves | Where-Object { $_ -match $pattern }).Count } |
        ForEach-Object { $script:StacksWithoutReader[$_] })
}

function Get-DependencyCoverage {
    param($Graph, $Scopes, [string[]] $TrackedFiles)

    $declared = @($Scopes | ForEach-Object { $_.dependsOn } | Where-Object { $_ }).Count
    $readers = @($Graph.readers)
    $found = @($readers | ForEach-Object { "$($_.name) found $($_.edges) edge(s) in $($_.projects) project(s)" })
    $summary = if ($found.Count) { $found -join ', ' } else { 'no manifest reader applies here' }
    $summary = "$summary; dependsOn declares $declared"
    if (@($Scopes).Count -lt 2) { return [pscustomobject]@{ summary = "$summary; fewer than two scopes, so no edge can exist"; warnings = @() } }

    $warnings = [System.Collections.Generic.List[string]]::new()
    foreach ($reader in @($readers | Where-Object { $_.projects -eq 0 })) {
        $warnings.Add("dependency reader $($reader.name) applies here but read no project - its manifests name nothing it can read")
    }
    foreach ($project in $Graph.unownedProjects) {
        $warnings.Add("project is owned by no scope, so its edges are not in the graph: $project")
    }
    $covered = @($readers | ForEach-Object { $_.scopes } | Where-Object { $_ } | Sort-Object -Unique).Count
    if ($covered -lt 2 -and $declared -eq 0) {
        $why = if ($readers.Count) { "the manifest readers ($(@($readers | ForEach-Object { $_.name }) -join ', ')) see fewer than two scopes" }
        else {
            $stacks = Get-StacksWithoutReader -TrackedFiles $TrackedFiles
            "no manifest reader applies (stacks seen: $(if ($stacks.Count) { $stacks -join ', ' } else { 'none it knows' }))"
        }
        $warnings.Add("downstream impact is not computed: $why and no scope declares dependsOn - write dependsOn between scopes from what their code imports")
    }
    [pscustomobject]@{ summary = $summary; warnings = @($warnings) }
}
