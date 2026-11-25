# A repository inside this folder keeps its own git index, so every git-based check here is blind to its files.
function Get-NestedRepositories {
    param([Parameter(Mandatory)][string] $RepoRoot)
    @(Get-ChildItem -LiteralPath $RepoRoot -Directory -Force -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -ne '.git' -and (Test-Path -LiteralPath (Join-Path $_.FullName '.git')) } |
            ForEach-Object Name | Sort-Object)
}

function Get-NestedRepositoryWarning {
    param([Parameter(Mandatory)][string] $RepoRoot)
    $nested = @(Get-NestedRepositories -RepoRoot $RepoRoot)
    if ($nested.Count -eq 0) { return $null }
    "$($nested.Count) git repositories inside this folder keep their own index ($($nested -join ', ')): route, verify, commit-check and the Stop check's view of shell edits do not see their files - install the kit inside each of them, or start the session in the one you work on"
}

# A folder that is no git work tree itself but holds repositories: the kit would see no change at all, so it refuses.
function Get-ParentFolderRefusal {
    param([Parameter(Mandatory)][string] $RepoRoot)
    $null = Invoke-Native { & git -C $RepoRoot rev-parse --is-inside-work-tree 2>$null }
    if ($LASTEXITCODE -eq 0) { return $null }
    $nested = @(Get-NestedRepositories -RepoRoot $RepoRoot)
    if ($nested.Count -eq 0) { return $null }
    "this folder is not a git repository but holds $($nested.Count) ($($nested -join ', ')), and git state is how the kit sees changes. Install the kit inside the repository you work on and start the session there."
}
