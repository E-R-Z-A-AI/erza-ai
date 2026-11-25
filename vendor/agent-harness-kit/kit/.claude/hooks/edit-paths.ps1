# The files one tool call edits, as absolute paths with forward slashes. Claude names the file in tool_input
# (file_path; notebook_path for NotebookEdit). Codex's apply_patch carries only the patch text, in tool_input.command,
# with paths relative to the session cwd: every Add, Update, Delete and Move-to line counts.

. (Join-Path $PSScriptRoot '../../.claude/scripts/workflow/platform/Portability.ps1')

function Get-EditedPaths {
    param([Parameter(Mandatory)] $Payload, [Parameter(Mandatory)][string] $RepoRoot)

    $toolInput = $Payload.tool_input
    if (-not $toolInput) { return @() }
    $named = @(foreach ($field in 'file_path', 'notebook_path', 'path') { if ($toolInput.$field) { "$($toolInput.$field)" } })

    $patch = $toolInput.command
    if ($patch -is [array]) { $patch = $patch -join "`n" }
    if ($patch -and ($Payload.tool_name -eq 'apply_patch' -or "$patch" -match '\*\*\* Begin Patch')) {
        $named += @([regex]::Matches("$patch", '(?m)^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+?)\s*$') | ForEach-Object { $_.Groups[1].Value })
    }

    # A relative or missing cwd would make GetFullPath throw, and a guard that throws exits 1, which blocks nothing.
    $base = if ($Payload.cwd -and [IO.Path]::IsPathRooted("$($Payload.cwd)")) { "$($Payload.cwd)" } else { $RepoRoot }
    @($named | Where-Object { $_ } | ForEach-Object { (Get-FullPath $_ $base) -replace '\\', '/' } | Select-Object -Unique)
}

# The path with every symbolic link and junction on the way resolved, for a file that may not exist yet. A link inside
# a task's writes can point anywhere; the guard checks where the bytes land, not the name the tool was given.
function Resolve-RealPath {
    param([Parameter(Mandatory)][string] $Path, [int] $Depth = 0)

    $full = [IO.Path]::GetFullPath($Path)
    $root = [IO.Path]::GetPathRoot($full)
    $parts = @($full.Substring($root.Length) -split '[\\/]' | Where-Object { $_ })
    $current = $root
    for ($i = 0; $i -lt $parts.Count; $i++) {
        $next = Join-Path $current $parts[$i]
        $item = Get-Item -LiteralPath $next -Force -ErrorAction SilentlyContinue
        if (-not $item) { $current = (@($next) + @($parts | Select-Object -Skip ($i + 1))) -join '/'; break }
        $link = Get-LinkTarget $item
        if ($link -and $Depth -lt 32) {
            $target = Get-FullPath $link (Split-Path $next -Parent)
            $next = Resolve-RealPath -Path $target -Depth ($Depth + 1)
        }
        $current = $next
    }
    $current -replace '\\', '/'
}
