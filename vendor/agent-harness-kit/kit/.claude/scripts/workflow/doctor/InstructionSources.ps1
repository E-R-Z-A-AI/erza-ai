# Instruction files above the repository root. Claude Code loads CLAUDE.md, CLAUDE.local.md and (with no CLAUDE.md)
# AGENTS.md from every directory above the one it starts in, so a clone under ~/Downloads takes whatever rules lie there,
# unreviewed by anyone who reviews this repository (https://code.claude.com/docs/en/memory).

$script:AncestorInstructionFiles = @('CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', '.claude/CLAUDE.md', '.claude/AGENTS.md')

function Test-AncestorInstructions {
    $userFile = [IO.Path]::GetFullPath((Join-Path ([Environment]::GetFolderPath('UserProfile')) '.claude/CLAUDE.md'))
    $warnings = [System.Collections.Generic.List[string]]::new()
    $dir = [IO.Directory]::GetParent((Get-RepoRoot))
    while ($dir) {
        foreach ($name in $script:AncestorInstructionFiles) {
            $path = [IO.Path]::GetFullPath((Join-Path $dir.FullName $name))
            # The person's own user-scope file is theirs by definition.
            if ($path -eq $userFile -or -not (Test-Path -LiteralPath $path -PathType Leaf)) { continue }
            $warnings.Add("instruction file outside this repository, loaded into every Claude Code session started here: $($path -replace '\\', '/') - nobody reviews it with this repository; move it, or exclude it with claudeMdExcludes")
        }
        $dir = $dir.Parent
    }
    @($warnings)
}

# AGENTS.md is the one source. Codex, Copilot, Cursor, goose and OpenCode read it themselves; these two read only their
# own file, which must import it (code.claude.com/docs/en/memory; github.com/google-gemini/gemini-cli docs/cli/gemini-md.md).
$script:VendorPointers = @{ 'CLAUDE.md' = 'Claude Code'; 'GEMINI.md' = 'Gemini CLI' }

function Test-VendorPointers {
    $root = Get-RepoRoot
    @(foreach ($name in $script:VendorPointers.Keys | Sort-Object) {
            $path = Join-Path $root $name
            $runtime = $script:VendorPointers[$name]
            if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { "$name is missing - $runtime does not read AGENTS.md on its own; re-run install.ps1"; continue }
            if ((Get-Content -Encoding UTF8 -Raw -LiteralPath $path) -notmatch '(?m)^@(\./)?AGENTS\.md\s*$') { "$name does not import AGENTS.md on a line of its own (@AGENTS.md) - $runtime gets other rules than every other agent" }
        })
}
