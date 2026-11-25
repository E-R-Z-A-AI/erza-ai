# One report, split into what is broken and what is merely unproven.
#
# The whole point of the split: a check that inspected nothing must never read as green. A scope with
# no gate, a hook pattern that matches no file, an architecture term that matches no type - each is a
# rule that looks enforced and is not.

$ErrorActionPreference = 'Stop'

. "$PSScriptRoot/../index/KnowledgeIndex.ps1"
. "$PSScriptRoot/HookWiring.ps1"
. "$PSScriptRoot/SkillSpec.ps1"
. "$PSScriptRoot/InstructionSources.ps1"
. "$PSScriptRoot/InstructionSize.ps1"
. "$PSScriptRoot/InstructionReferences.ps1"
. "$PSScriptRoot/../skills/SharedSkills.ps1"
. "$PSScriptRoot/NestedRepositories.ps1"
. "$PSScriptRoot/Interpreter.ps1"
. "$PSScriptRoot/DependencyCoverage.ps1"
. "$PSScriptRoot/../impact/VerificationRunner.ps1"
. "$PSScriptRoot/../commit/CommitGuard.ps1"
. "$PSScriptRoot/../scopes/SourceEdges.ps1"

function Test-ArchitectureTerms {
    param([Parameter(Mandatory)] $Config)

    $script:ArchitectureTermsInspected = 0
    if (-not $Config.architectureTests -or -not $Config.architectureTests.path) { return @() }
    $root = Get-RepoRoot
    $directory = Join-Path $root $Config.architectureTests.path
    if (-not (Test-Path $directory)) {
        return @("architecture tests not found at $($Config.architectureTests.path) - no boundary rule was inspected")
    }
    $methods = ($Config.architectureTests.dependencyTermMethods | ForEach-Object { [regex]::Escape($_) }) -join '|'
    $warnings = [System.Collections.Generic.List[string]]::new()
    $script:ArchitectureTermsInspected = 0
    foreach ($file in (Get-ChildItem -Path $directory -Filter '*.cs' -File -Recurse)) {
        $text = Get-Content -Encoding UTF8 -Raw -LiteralPath $file.FullName
        foreach ($call in [regex]::Matches($text, "(?s)(?:$methods)\s*\((?<args>.*?)\)")) {
            foreach ($literal in [regex]::Matches($call.Groups['args'].Value, '"(?<term>[^"]*)"')) {
                $term = $literal.Groups['term'].Value
                $script:ArchitectureTermsInspected++
                # A NetArchTest dependency term is a prefix match; a leading or trailing dot cannot
                # match any type name, so the rule passes green having checked nothing.
                if ($term -and ($term.StartsWith('.') -or $term.EndsWith('.'))) {
                    $warnings.Add("dependency term matches nothing (leading/trailing dot): `"$term`" in $(ConvertTo-RelativePath $file.FullName)")
                }
            }
        }
    }
    @($warnings | Sort-Object -Unique)
}

# A term the repo retired (a renderer, a provider, a document's authority) that a current doc still states as
# present is a wrong map, not a stale one. Exempt: history folders, and any line or file head that already says
# the thing is gone, so a banner or a dated note is the way to silence a warning, never deleting the record.
function Test-RetiredTerms {
    param([Parameter(Mandatory)] $Config)

    $terms = @($Config.knowledge.retiredTerms)
    $script:RetiredTermsInspected = $terms.Count
    if ($terms.Count -eq 0) { return @() }
    $root = Get-RepoRoot
    $exempt = @($Config.knowledge.retiredTermsExempt)
    $spoken = '(?i)supersed|withdr|archiv|histor|deleted|removed|retired|replaced|postpon|no longer|lost its|closed|settled|stale|re-platformed|before 20'
    $warnings = [System.Collections.Generic.List[string]]::new()
    foreach ($file in (Get-KnowledgeFiles -Config $Config)) {
        if ($exempt | Where-Object { $_ -and $file.path.StartsWith($_) }) { continue }
        $lines = @(Get-Content -Encoding UTF8 -LiteralPath (Join-Path $root $file.path))
        if ((($lines | Select-Object -First 10) -join "`n") -match $spoken) { continue }
        for ($i = 0; $i -lt $lines.Count; $i++) {
            if ($lines[$i] -match $spoken) { continue }
            foreach ($t in $terms) {
                if ($lines[$i] -match $t.pattern) {
                    $warnings.Add("retired term `"$($t.name)`" (since $($t.since); now: $($t.replacement)) in $($file.path):$($i + 1) - banner the file or fix the line")
                }
            }
        }
    }
    @($warnings | Sort-Object -Unique)
}

# A knowledge file past the limit is read as a whole by every session that needs one fact in it; the budget is in
# scopes.json (knowledge.maxLines). Dated records (proposals, evaluations, discussions, archive) are long by nature.
function Test-KnowledgeSize {
    param([Parameter(Mandatory)] $Config)

    $limit = [int]$Config.knowledge.maxLines
    if ($limit -le 0) { return @() }
    $exempt = @($Config.knowledge.maxLinesExempt)
    $warnings = [System.Collections.Generic.List[string]]::new()
    foreach ($file in (Get-KnowledgeFiles -Config $Config)) {
        if ($exempt | Where-Object { $_ -and $file.path.StartsWith($_) }) { continue }
        if ($file.lines -gt $limit) {
            $warnings.Add("knowledge file over $limit lines: $($file.path) ($($file.lines)) - split it by question, or move dated detail into a short History table at its end")
        }
    }
    @($warnings | Sort-Object -Unique)
}

# specs/README.md (reading guide) and specs/SPEC-INDEX.md (classification of record) must each carry a row for every
# numbered spec on disk, and every spec link in them must resolve; SPEC-INDEX silently lacked 81-86 for a month.
function Test-SpecIndex {
    $root = Get-RepoRoot
    $specs = Join-Path $root '.agents/specs'
    if (-not (Test-Path $specs)) { return @() }
    $errors = [System.Collections.Generic.List[string]]::new()
    $numbers = @(Get-ChildItem -Path $specs -Filter '*.md' -File | Where-Object { $_.Name -match '^(\d{2})-' } | ForEach-Object { $Matches[1] } | Sort-Object -Unique)
    foreach ($index in @('README.md', 'SPEC-INDEX.md')) {
        $path = Join-Path $specs $index
        if (-not (Test-Path $path)) { $errors.Add("specs/$index is missing"); continue }
        $text = Get-Content -Encoding UTF8 -Raw -LiteralPath $path
        foreach ($n in $numbers) {
            if ($text -notmatch "(?m)^\|\s*(~~)?$n(~~)?\s*\|") { $errors.Add("specs/$index has no row for spec $n - workflow.ps1 specs sync-index adds the missing rows") }
        }
        foreach ($link in [regex]::Matches($text, '\]\(((?:\.\./archive/specs/)?\d{2}-[^)#]+\.md)\)')) {
            $target = Join-Path $specs $link.Groups[1].Value
            if (-not (Test-Path -LiteralPath $target)) { $errors.Add("specs/$index links a spec that does not exist: $($link.Groups[1].Value)") }
        }
    }
    @($errors | Sort-Object -Unique)
}

# A heading that carries a date is a changelog entry, not a topic: the reader has to replay the file in order to
# learn the present state (leads.md: 21 of 24 headings dated on 2026-11-09). WRITING.md rule 2.
function Test-DatedHeadings {
    param([Parameter(Mandatory)] $Config)

    $under = @($Config.knowledge.noDatedHeadingsUnder)
    if ($under.Count -eq 0) { return @() }
    $root = Get-RepoRoot
    $warnings = [System.Collections.Generic.List[string]]::new()
    foreach ($file in (Get-KnowledgeFiles -Config $Config)) {
        if (-not ($under | Where-Object { $_ -and $file.path.StartsWith($_) })) { continue }
        if ($file.path -match '/_TEMPLATE\.md$|/README\.md$') { continue }
        $lines = @(Get-Content -Encoding UTF8 -LiteralPath (Join-Path $root $file.path))
        $hits = @(for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i] -match '^#{2,3} .*\b20\d\d-\d\d(-\d\d)?\b') { $i + 1 } })
        if ($hits.Count -gt 0) {
            $warnings.Add("dated headings in a map ($($hits.Count)): $($file.path) lines $($hits -join ', ') - headings are topics; put the date in the sentence or move the section into a History table at the end (WRITING.md)")
        }
    }
    @($warnings | Sort-Object -Unique)
}

# An earlier kit read these; the engine now reads .agents/harness/. A survivor is config that silently stopped counting.
function Test-RetiredLayout {
    $root = Get-RepoRoot
    $errors = @(foreach ($old in '.claude/scripts/workflow/config/scopes.json', '.claude/scripts/workflow/config/context.json') {
            if (Test-Path (Join-Path $root $old)) { "$old is from an earlier kit layout and is no longer read - merge it into .agents/harness/$(Split-Path -Leaf $old) and delete it" }
        })
    $map = Join-Path $root '.claude/hooks/maintenance-map.ps1'
    if ((Test-Path $map) -and (Get-Content -Encoding UTF8 -Raw -LiteralPath $map) -match '\$script:MaintenanceRules\s*=') {
        $errors += '.claude/hooks/maintenance-map.ps1 still holds rows (earlier kit layout) - run install.ps1 -Update'
    }
    @($errors)
}

# The kit reads none of these since 2.0.0; they stay until their owner removes them, said once here.
function Test-RetiredDocs {
    $root = Get-RepoRoot
    @(foreach ($old in '.agents/harness/maintenance-rows.ps1', '.agents/MAINTENANCE.md', '.agents/ROUTER.md', '.agents/INDEX.md', '.claude/scripts/measure-knowledge.ps1') {
            if (Test-Path (Join-Path $root $old)) { "$old is no longer read by the kit (2.0.0: docs update at task close and in the weekly drift report; product and protected paths live in scopes.json) - keep it as a doc for people or delete it" }
        })
}

# productPaths and protectedPaths are regexes the gate and the commit check apply; one that does not compile would
# make them fail open or refuse everything. A doc a scope names and that is missing is a drift report with no subject.
function Test-PathSettings {
    param([Parameter(Mandatory)] $Config)
    $root = Get-RepoRoot
    $errors = [System.Collections.Generic.List[string]]::new()
    $warnings = [System.Collections.Generic.List[string]]::new()
    if ($Config.PSObject.Properties['productPaths'] -and $Config.productPaths) {
        try { $null = [regex]::new("$($Config.productPaths)") } catch { $errors.Add("scopes.json productPaths is not a valid regex: $($_.Exception.Message)") }
    }
    foreach ($rule in @(if ($Config.PSObject.Properties['protectedPaths']) { $Config.protectedPaths })) {
        if (-not $rule.pattern -or -not $rule.reason) { $errors.Add("scopes.json protectedPaths has an entry without a pattern and a reason: $($rule | ConvertTo-Json -Compress)"); continue }
        try { $null = [regex]::new("$($rule.pattern)") } catch { $errors.Add("scopes.json protectedPaths pattern '$($rule.pattern)' is not a valid regex: $($_.Exception.Message)") }
    }
    foreach ($scope in @($Config.scopes)) {
        foreach ($doc in @($scope.docs | Where-Object { $_ })) {
            if (-not (Test-Path -LiteralPath (Join-Path $root $doc))) { $warnings.Add("scope $($scope.id) names doc $doc, which does not exist - the drift report watches nothing there") }
        }
    }
    [pscustomobject]@{ errors = @($errors); warnings = @($warnings) }
}

# CI is the one place no machine can skip: the commit hook is per clone and agents can pass --no-verify.
function Test-CiSteps {
    $root = Get-RepoRoot
    $files = @(Get-ChildItem (Join-Path $root '.github/workflows') -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -in '.yml', '.yaml' }) +
        @('.gitlab-ci.yml', 'azure-pipelines.yml', 'bitbucket-pipelines.yml', 'Jenkinsfile' | ForEach-Object { Join-Path $root $_ } | Where-Object { Test-Path $_ } | ForEach-Object { Get-Item $_ })
    $text = ($files | ForEach-Object { Read-TextFile $_.FullName }) -join "`n"
    $missing = @('commit-check', 'doctor', 'tasks check' | Where-Object { $text -notmatch "workflow(\.ps1)?['`"]?\s+$([regex]::Escape($_))" })
    if ($missing.Count -eq 0) { return @() }
    @("no CI file runs the harness's $($missing -join ', ') - CI is what binds every clone and every agent; add the steps from the CI section of .agents/HARNESS.md")
}

function Get-UnownedPathSummary {
    param([string[]] $TrackedFiles, $Scopes)

    $counts = @{}
    foreach ($file in $TrackedFiles) {
        if ((Resolve-ScopeChain -Path $file -Scopes $Scopes).Count -gt 0) { continue }
        $top = ($file -split '/')[0]
        if ($file -notmatch '/') { $top = '<repo root>' }
        $counts[$top] = 1 + [int]$counts[$top]
    }
    @($counts.GetEnumerator() | Sort-Object -Property @{ Expression = { $_.Value }; Descending = $true }, @{ Expression = { $_.Key } } | ForEach-Object {
            "no scope owns $($_.Value) tracked file(s) under $($_.Key) - changes there route to nothing"
        })
}

function Invoke-Doctor {
    param($Config)

    if (-not $Config) { $Config = Import-ScopeConfig }
    $scopes = Get-Scopes -Config $Config
    $tracked = Get-TrackedFiles

    $errors = [System.Collections.Generic.List[string]]::new()
    $warnings = [System.Collections.Generic.List[string]]::new()

    $model = Test-ScopeModel -Config $Config -Scopes $scopes
    foreach ($item in $model.errors) { $errors.Add($item) }
    foreach ($item in $model.warnings) { $warnings.Add($item) }

    $indexError = Test-KnowledgeIndex -Config $Config
    if ($indexError) { $errors.Add($indexError) }

    foreach ($item in (Test-HandoffEntries)) { $errors.Add($item) }
    foreach ($item in (Test-InstructionFileSize -TrackedFiles $tracked)) { $errors.Add($item) }
    foreach ($item in (Test-RetiredLayout)) { $errors.Add($item) }
    foreach ($item in (Test-CiSteps)) { $warnings.Add($item) }
    $interpreter = Get-HookInterpreter
    if ($interpreter.hooks -eq 'powershell') {
        $warnings.Add("the hooks run under Windows PowerShell 5.1$(if ($interpreter.forced) { ' (HARNESS_INTERPRETER)' } else { ' only: PowerShell 7 is not on PATH' }) - each hook start is slower and an edit waits on it; install PowerShell 7 (aka.ms/powershell)")
    }
    $pathSettings = Test-PathSettings -Config $Config
    foreach ($item in $pathSettings.errors) { $errors.Add($item) }
    foreach ($item in $pathSettings.warnings) { $warnings.Add($item) }
    foreach ($item in (Test-RetiredDocs)) { $warnings.Add($item) }

    $hooks = Test-HookWiring
    foreach ($item in $hooks.errors) { $errors.Add($item) }
    foreach ($item in $hooks.warnings) { $warnings.Add($item) }

    $skills = Test-SkillSpec
    foreach ($item in $skills.errors) { $errors.Add($item) }
    foreach ($issue in (Test-SharedSkills -Config $Config).issues) { $errors.Add((Format-SharedSkillIssue $issue)) }
    foreach ($item in (Test-AncestorInstructions)) { $warnings.Add($item) }
    foreach ($item in (Test-InstructionReferences)) { $warnings.Add($item) }
    foreach ($item in (Test-VendorPointers)) { $warnings.Add($item) }

    $tasks = Test-TaskContracts -RepoRoot (Get-RepositoryRoot) -ContextConfig (Import-ContextConfig)
    foreach ($item in $tasks.errors) { $errors.Add($item) }
    foreach ($item in $tasks.warnings) { $warnings.Add($item) }
    $hookWarning = Get-CommitHookWarning -RepoRoot (Get-RepositoryRoot)
    if ($hookWarning) { $warnings.Add($hookWarning) }
    else { $sharedHooks = Get-SharedHooksNote -RepoRoot (Get-RepositoryRoot); if ($sharedHooks) { $warnings.Add($sharedHooks) } }
    $nestedWarning = Get-NestedRepositoryWarning -RepoRoot (Get-RepositoryRoot)
    if ($nestedWarning) { $warnings.Add($nestedWarning) }

    foreach ($item in (Test-ArchitectureTerms -Config $Config)) { $warnings.Add($item) }
    foreach ($item in (Test-RetiredTerms -Config $Config)) { $warnings.Add($item) }
    foreach ($item in (Test-KnowledgeSize -Config $Config)) { $warnings.Add($item) }
    foreach ($item in (Test-DatedHeadings -Config $Config)) { $warnings.Add($item) }
    foreach ($item in (Test-SpecIndex)) { $errors.Add($item) }
    $lastRun = Get-LastVerification -Config $Config
    if ($lastRun -and $null -eq $lastRun.passed) { $warnings.Add("the last verify -Execute run executed no command ($($lastRun.path)) - it proves nothing about this change; give the changed scopes a verification command and run it again") }
    foreach ($item in (Get-UnownedPathSummary -TrackedFiles $tracked -Scopes $scopes)) { $warnings.Add($item) }

    $graph = Get-ProjectEdges -Config $Config -Scopes $scopes
    $dependency = Get-DependencyCoverage -Graph $graph -Scopes $scopes -TrackedFiles $tracked
    foreach ($item in $dependency.warnings) { $warnings.Add($item) }
    if (@($scopes).Count -ge 2) {
        $source = Get-SourceEdges -Scopes $scopes -TrackedFiles $tracked -Root (Get-RepoRoot)
        $drift = Compare-SourceEdges -Source $source -Scopes $scopes -ManifestEdges $graph.edges
        if ($drift.undeclared.Count) {
            $examples = (@($drift.undeclared | Select-Object -First 3) | ForEach-Object { Format-SourceEdge $_ }) -join '; '
            $warnings.Add("source imports suggest $($drift.undeclared.Count) edge(s) that neither a manifest reader nor dependsOn has: $examples$(if ($drift.undeclared.Count -gt 3) { '; ...' }) - write dependsOn on the importing scope where they hold (workflow.ps1 edges -FromSource lists them all)")
        }
        foreach ($e in $drift.unsupported) { $warnings.Add("dependsOn $($e.from) -> $($e.to): no using or relative import in the source of $($e.from) names $($e.to) - check it still holds; DI, reflection and global usings do not show") }
    }

    $files = @(Get-KnowledgeFiles -Config $Config)
    $reachable = Get-ReachableKnowledge -Config $Config -Files $files
    foreach ($file in $files) {
        if (-not $reachable.Contains($file.path)) {
            $warnings.Add("unreachable from $($Config.knowledge.entryDocuments -join ' / '): $($file.path)")
        }
    }

    [pscustomobject]@{
        passed   = $errors.Count -eq 0
        errors   = @($errors)
        warnings = @($warnings)
        profile  = Get-HarnessProfile
        interpreter = Get-HookInterpreter
        dependencies = $dependency.summary
        checked  = [pscustomobject]@{
            scopes            = $scopes.Count
            trackedFiles      = $tracked.Count
            projectEdges      = $graph.edges.Count
            knowledgeFiles    = $files.Count
            architectureTerms = $script:ArchitectureTermsInspected
            retiredTerms      = $script:RetiredTermsInspected
            hookCommands      = $hooks.commands
            tasks             = $tasks.tasks
            skills            = $skills.checked
        }
    }
}
