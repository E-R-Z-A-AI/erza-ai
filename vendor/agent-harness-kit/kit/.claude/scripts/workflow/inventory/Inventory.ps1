# One compact text of what /harness-init otherwise rediscovers with dozens of shell pipelines: files per folder and
# extension, manifests and the stack each implies, CI run lines, test projects, nested repositories, the size tier,
# the manifest readers' edges and the recent fix/revert titles. Built from what doctor and the readers already compute.

$script:InventoryManifests = [ordered]@{
    '\.(sln|slnx)$'                         = '.NET solution'
    '\.(cs|fs|vb)proj$'                     = '.NET project'
    '^(global\.json|Directory\.Build\.props)$' = '.NET build settings'
    '^package\.json$'                       = 'Node / JS / TS'
    '^(pnpm-workspace\.yaml|turbo\.json|nx\.json|lerna\.json)$' = 'JS monorepo'
    '^tsconfig[^/]*\.json$'                 = 'TypeScript'
    '^pyproject\.toml$|^requirements[^/]*\.txt$|^setup\.py$' = 'Python'
    '^go\.mod$'                             = 'Go'
    '^Cargo\.toml$'                         = 'Rust'
    '^pom\.xml$'                            = 'Java (Maven)'
    '^(settings|build)\.gradle(\.kts)?$'    = 'Java / Kotlin (Gradle)'
    '^Gemfile$'                             = 'Ruby'
    '^composer\.json$'                      = 'PHP'
    '^mix\.exs$'                            = 'Elixir'
    '^pubspec\.yaml$'                       = 'Dart / Flutter'
    '^Package\.swift$'                      = 'Swift'
    '^(CMakeLists\.txt|meson\.build|Makefile)$' = 'C / C++ / make'
    '^Dockerfile[^/]*$|^docker-compose[^/]*\.ya?ml$|^compose\.ya?ml$' = 'containers'
    '\.(tf|bicep)$|^Chart\.yaml$|^kustomization\.yaml$' = 'infrastructure'
}

# Not source: vendored, generated and build output, as references/stack-detection.md lists them.
$script:InventoryExcluded = '(^|/)(node_modules|vendor|dist|build|out|bin|obj|target|\.next|\.nuxt|\.venv|__pycache__|coverage)/|\.(generated|g|designer)\.[^/]+$|\.min\.(js|css)$|(^|/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|poetry\.lock|go\.sum)$'
$script:InventoryHarness = '^(\.agents|\.claude|\.codex|\.git|\.harness-archive)/|^(AGENTS|CLAUDE|GEMINI)\.md$'

function Get-SizeTier([int] $Count) {
    if ($Count -lt 50) { 'Seed (< 50 source files)' } elseif ($Count -lt 300) { 'Small (50-300)' } elseif ($Count -lt 1500) { 'Medium (300-1500)' } else { 'Large (1500+)' }
}

function Get-CiRunLines {
    param([Parameter(Mandatory)][string] $Root, [string[]] $Files)
    $ci = @($Files | Where-Object { $_ -match '^\.github/workflows/[^/]+\.ya?ml$|^\.gitlab-ci\.yml$|^azure-pipelines[^/]*\.ya?ml$|^\.circleci/config\.yml$|^bitbucket-pipelines\.yml$' })
    foreach ($file in $ci) {
        $lines = @((Read-TextFile "$Root/$file") -split "`r?`n")
        for ($i = 0; $i -lt $lines.Count; $i++) {
            if ($lines[$i] -notmatch '^\s*-?\s*(run|script|command)\s*:\s*(.*)$') { continue }
            $command = $Matches[2].Trim()
            # A block scalar (| or >): its first line is the command worth showing.
            if ($command -match '^[|>][-+]?$') {
                $command = @($lines | Select-Object -Skip ($i + 1) -First 4 | ForEach-Object { $_.Trim() } | Where-Object { $_ -and $_ -notmatch '^set -' })[0]
            }
            if ($command) { "${file}:$($i + 1)  $command" }
        }
    }
}

function Get-RepositoryInventory {
    param([Parameter(Mandatory)] $Config, [int] $ListLength = 12)

    $root = Get-RepoRoot
    $tracked = @(Get-TrackedFiles)
    $source = @($tracked | Where-Object { $_ -notmatch $script:InventoryExcluded -and $_ -notmatch $script:InventoryHarness })
    $out = [System.Collections.Generic.List[string]]::new()
    $head = "$(Invoke-Native { & git -C $root log -1 --format='%h %cs' 2>$null })".Trim()
    $out.Add("INVENTORY of $(Split-Path -Leaf $root) at $(if ($head) { $head } else { 'no commit' }): $($tracked.Count) tracked files, $($source.Count) source files after vendored, generated, build and harness folders")
    $out.Add("Size tier: $(Get-SizeTier $source.Count)")

    $out.Add('Files per top-level folder (source files; top extensions):')
    $folders = @($source | Group-Object { if ($_ -match '/') { ($_ -split '/')[0] + '/' } else { '<root>' } } | Sort-Object Count -Descending)
    foreach ($g in @($folders | Select-Object -First $ListLength)) {
        $ext = @($g.Group | Group-Object { if ($_ -match '\.([^./]+)$') { ".$($Matches[1].ToLowerInvariant())" } else { '(none)' } } | Sort-Object Count -Descending | Select-Object -First 4 | ForEach-Object { "$($_.Name) $($_.Count)" })
        $out.Add(("  {0,-28} {1,6}  {2}" -f $g.Name, $g.Count, ($ext -join ', ')))
    }
    if ($folders.Count -gt $ListLength) { $out.Add("  ... and $($folders.Count - $ListLength) more folders") }

    $out.Add('Manifests (what each implies; up to three paths):')
    $manifests = @($tracked | Where-Object { $_ -notmatch $script:InventoryExcluded })
    foreach ($pattern in $script:InventoryManifests.Keys) {
        $hits = @($manifests | Where-Object { ($_ -split '/')[-1] -match $pattern })
        if ($hits.Count -eq 0) { continue }
        $out.Add(("  {0,-26} {1,4}  {2}{3}" -f $script:InventoryManifests[$pattern], $hits.Count, (($hits | Select-Object -First 3) -join ', '), $(if ($hits.Count -gt 3) { ', ...' })))
    }

    $graph = Get-ProjectEdges -Config $Config -Scopes (Get-Scopes -Config $Config)
    $readers = @($graph.readers | ForEach-Object { "$($_.name): $($_.projects) project(s), $($_.edges) scope edge(s)" })
    $out.Add("Manifest readers: $(if ($readers.Count) { $readers -join '; ' } else { 'none applies' })$(if (-not ($Config.projectGraph -and $Config.projectGraph.enabled) -and @($tracked -match '\.(cs|fs|vb)proj$').Count) { '; .NET reader off until projectGraph.enabled and csprojGlobs are set' })")

    $out.Add('CI run lines:')
    $ci = @(Get-CiRunLines -Root $root -Files $tracked)
    if ($ci.Count -eq 0) { $out.Add('  none found (.github/workflows, .gitlab-ci.yml, azure-pipelines, .circleci, bitbucket-pipelines)') }
    foreach ($line in @($ci | Select-Object -First $ListLength)) { $out.Add("  $line") }
    if ($ci.Count -gt $ListLength) { $out.Add("  ... and $($ci.Count - $ListLength) more") }

    $tests = @($tracked | Where-Object { $_ -match '(^|/)[^/]*\.?Tests?\.(cs|fs|vb)proj$|(^|/)[^/]*(Tests?|Specs?)\.(cs|fs|vb)proj$' })
    $testFiles = @($source | Where-Object { $_ -match '\.(test|spec)\.[jt]sx?$|(^|/)test_[^/]+\.py$|_test\.go$' })
    $testDirs = @($source | ForEach-Object { if ($_ -match '^(.*?(?:^|/)(?:tests?|__tests__|spec|e2e))/') { "$($Matches[1])/" } } | Sort-Object -Unique)
    $out.Add("Tests: $($tests.Count) test project(s)$(if ($tests.Count) { ': ' + (($tests | Select-Object -First 4) -join ', ') + $(if ($tests.Count -gt 4) { ', ...' }) }); $($testFiles.Count) test file(s) by name; test folders: $(if ($testDirs.Count) { ($testDirs | Select-Object -First 4) -join ', ' } else { 'none' })")

    $nested = @(Invoke-Native { & git -C $root ls-files -s 2>$null } | Where-Object { $_ -match '^160000 ' } | ForEach-Object { ($_ -split "`t", 2)[1] })
    $out.Add("Nested repositories (gitlinks): $(if ($nested.Count) { $nested -join ', ' } else { 'none' })")

    $out.Add('Recent fix/revert commits (the one history search Phase 2 needs):')
    $fixes = @(Invoke-Native { & git -C $root log --oneline -i -E --grep='fix|revert|hotfix' -n $ListLength 2>$null })
    if ($fixes.Count -eq 0) { $out.Add('  none') }
    foreach ($f in $fixes) { $out.Add("  $f") }
    $out
}
