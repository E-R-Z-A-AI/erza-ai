. "$PSScriptRoot/../docs/DriftReport.ps1"

# A path AGENTS.md or CLAUDE.md names that is not there sends every session to a file it cannot open.
function Test-InstructionReferences {
    $root = Get-RepoRoot
    foreach ($doc in 'AGENTS.md', 'CLAUDE.md') {
        foreach ($group in @(Find-MissingPathMentions -Root $root -Doc $doc | Group-Object path)) {
            $lines = @($group.Group | ForEach-Object line)
            $isFolder = $group.Name.EndsWith('/')
            $fix = if ($isFolder) { "create it with a README.md that says what belongs there, or remove the line" } else { "create it, or correct the line" }
            "$doc line $($lines -join ', ') names ``$($group.Name)``, which does not exist - $fix"
        }
    }
}
