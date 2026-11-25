# Codex reads project instructions only up to project_doc_max_bytes (32768 by default; the setting and value are
# in the shipped CLI) and drops the rest, so one very long line passes a line budget and is silently cut.
$script:InstructionFilePattern = '(^|/)(AGENTS|CLAUDE|GEMINI)\.md$'
$script:InstructionFileMaxBytesDefault = 32768

function Get-InstructionFileLimit {
    $limit = try { [int64] (Import-ContextConfig).instructionFileMaxBytes } catch { 0 }
    if ($limit -gt 0) { $limit } else { $script:InstructionFileMaxBytesDefault }
}

function Test-InstructionFileSize {
    param([string[]] $TrackedFiles)

    $root = Get-RepoRoot
    $limit = Get-InstructionFileLimit
    # A folder the repository marks as not its own knowledge (knowledge.excludePaths, vendored skills) is not its instructions.
    $excluded = @(try { (Import-ScopeConfig).knowledge.excludePaths } catch { @() })
    @(foreach ($file in @($TrackedFiles | Where-Object { $_ -match $script:InstructionFilePattern })) {
            if ($excluded | Where-Object { $_ -and $file.StartsWith($_, [StringComparison]::OrdinalIgnoreCase) }) { continue }
            $path = Join-Path $root $file
            if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { continue }
            $size = (Get-Item -LiteralPath $path).Length
            if ($size -gt $limit) {
                "$file is $size bytes, over the $limit-byte limit (instructionFileMaxBytes in context.json): Codex cuts project instructions past project_doc_max_bytes, so everything after the first $limit bytes is never read - move detail into .agents/ and keep this file short"
            }
        })
}
