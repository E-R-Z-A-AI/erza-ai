# The commit check: what must hold, read from git state, so it binds every committer and every agent whether it ran
# hooks or wrote through the shell. Git runs it as the commit-msg hook (`commit-hook install`), where it sees the staged
# change and the message; CI runs `commit-check -Range <base>..HEAD` over pushed commits.

. "$PSScriptRoot/KnowledgeGate.ps1"
. "$PSScriptRoot/BlockedLiterals.ps1"
. "$PSScriptRoot/../guards/ProtectedPaths.ps1"

$script:CommitHookMarker = 'agent-harness-kit commit-check'
$script:IndexHookMarker = 'agent-harness-kit index-refresh'
$script:SecretAllowMarker = 'harness-allow-secret'
$script:ApprovalTrailer = '(?im)^Approved-by:[ \t]*\S'
# Formats with a fixed shape, so a hit is almost never a false alarm; a generic "password = ..." rule would be.
$script:SecretFormats = @(
    @{ Name = 'a private key'; Pattern = '-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----' }
    @{ Name = 'an AWS access key id'; Pattern = '\b(?:AKIA|ASIA)[0-9A-Z]{16}\b' }
    @{ Name = 'a GitHub token'; Pattern = '\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})' }
    @{ Name = 'a Slack token'; Pattern = '\bxox[abposr]-[A-Za-z0-9-]{10,}' }
    @{ Name = 'an Anthropic API key'; Pattern = '\bsk-ant-[A-Za-z0-9_-]{20,}' }
    @{ Name = 'an OpenAI API key'; Pattern = '\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{40,}' }
    @{ Name = 'a Google API key'; Pattern = '\bAIza[0-9A-Za-z_-]{35}\b' }
    @{ Name = 'a Stripe live key'; Pattern = '\b[rs]k_live_[0-9A-Za-z]{24,}' }
)

function Get-StagedPaths {
    param([Parameter(Mandatory)][string] $RepoRoot)
    $out = Invoke-Native { & git -C $RepoRoot -c core.quotepath=off diff --cached --name-only --no-renames -z 2>$null }
    if ($LASTEXITCODE -ne 0) { throw 'git could not list the staged changes' }
    @("$out" -split "`0" | Where-Object { $_ })
}

function Get-GitText {
    param([Parameter(Mandatory)][string] $RepoRoot, [Parameter(Mandatory)][string] $Spec)
    $out = @(Invoke-Native { & git -C $RepoRoot -c core.quotepath=off show $Spec 2>$null })
    if ($LASTEXITCODE -ne 0) { return $null }
    $out -join "`n"
}

# Added lines of a unified diff with -U0, with their file and line number.
function ConvertFrom-AddedLines {
    param([string[]] $Diff)
    $file = $null; $line = 0
    foreach ($text in $Diff) {
        if ($text -match '^\+\+\+ (?:b/)?(.*)$') { $file = $Matches[1]; continue }
        if ($text -match '^@@ -\S+ \+(\d+)') { $line = [int]$Matches[1]; continue }
        if (-not $text.StartsWith('+') -or $text.StartsWith('+++')) { continue }
        [pscustomobject]@{ file = $file; line = $line; text = $text.Substring(1) }
        $line++
    }
}

function Get-StagedAddedLines {
    param([Parameter(Mandatory)][string] $RepoRoot)
    ConvertFrom-AddedLines @(Invoke-Native { & git -C $RepoRoot -c core.quotepath=off diff --cached --no-color --no-ext-diff -U0 2>$null })
}

# The value itself is never printed, only where it is.
function Find-Secrets {
    param($Added)
    foreach ($a in @($Added)) {
        if ($a.text.Contains($script:SecretAllowMarker)) { continue }
        foreach ($format in $script:SecretFormats) {
            if ($a.text -cmatch $format.Pattern) { "$($a.file):$($a.line) adds what looks like $($format.Name) - remove it and rotate it if it is real; a known fake gets '$script:SecretAllowMarker' on its line" }
        }
    }
}

# The message without the comment lines git adds to the editor template.
function Read-CommitMessage {
    param([string] $MessageFile)
    if (-not $MessageFile -or -not (Test-Path -LiteralPath $MessageFile)) { return $null }
    (@((Read-TextFile $MessageFile) -split '\r?\n' | Where-Object { -not $_.StartsWith('#') }) -join "`n").Trim()
}

# Rules on one commit's paths and message, shared by the hook and -Range: errors refuse, warnings are printed.
function Test-CommitContent {
    param([Parameter(Mandatory)][string] $RepoRoot, [string[]] $Paths, $Message)
    $errors = [System.Collections.Generic.List[string]]::new()
    $warnings = [System.Collections.Generic.List[string]]::new()
    $approved = $Message -and $Message -match $script:ApprovalTrailer
    $rules = Get-ProtectedPathRules
    foreach ($p in $Paths) {
        $reasons = @(Get-ProtectedReasons -Relative $p -Rules $rules)
        if ($reasons.Count -and -not $approved) {
            $errors.Add("$p is $($reasons -join ', ') (scopes.json protectedPaths) - a change to it needs an 'Approved-by: <name>' trailer in the commit message from the person who allowed it")
        }
    }
    # A message that says what ran is the record a reviewer reads; a warning, because a commit is not the place to stop.
    if ($null -ne $Message -and $Message -notmatch '(?im)^Check:[ \t]*\S') {
        $pattern = Get-ProductPattern
        $product = @($Paths | Where-Object { $_ -match $pattern })
        if ($product.Count) { $warnings.Add("product code changed ($($product.Count) file(s)) and the message has no 'Check:' line - name what ran and its result, or 'Check: not run' and why") }
    }
    # Decisions are the owner's: an agent's view of one goes to .agents/proposals/inbox/ (workflow propose).
    $decisions = @($Paths | Where-Object { $_ -match '^\.agents/decisions/' -and $_ -notmatch '/(README|_TEMPLATE)\.md$' })
    if ($decisions.Count -and -not $approved) {
        $errors.Add("$($decisions -join ', ') - .agents/decisions/ is human-owned: the commit needs an 'Approved-by: <name>' trailer from its owner; an agent's lesson or rule goes to workflow propose instead")
    }
    [pscustomobject]@{ errors = @($errors); warnings = @($warnings) }
}

function Test-StagedChanges {
    param([Parameter(Mandatory)][string] $RepoRoot, [string] $MessageFile)

    $root = ($RepoRoot -replace '\\', '/').TrimEnd('/')
    $errors = [System.Collections.Generic.List[string]]::new()
    $warnings = [System.Collections.Generic.List[string]]::new()
    $staged = @(Get-StagedPaths -RepoRoot $RepoRoot)
    $held = @(Get-TaskWriteScopes -RepoRoot $RepoRoot | Where-Object { $_.worktree -eq $root })
    foreach ($scope in $held) {
        $outside = @($staged | Where-Object { -not (Test-ScopeAllows -Scope $scope -Relative $_) })
        foreach ($own in @($outside | Where-Object { Test-OwnContract -Scope $scope -Relative $_ })) {
            $outside = @($outside | Where-Object { $_ -ne $own })
            $before = Get-GitText -RepoRoot $RepoRoot -Spec "HEAD:$own"
            $after = Get-GitText -RepoRoot $RepoRoot -Spec ":$own"
            # A contract this commit adds is the orchestrator's first version; there is nothing it widens yet.
            if ($null -eq $before -and $null -ne $after) { continue }
            if ($null -ne $after -and (Test-ContractStateChange $before $after)) { continue }
            $errors.Add("staged change to $own, its own contract, beyond its state - a task cannot change the writes and accept commands it is held to. Unstage it; the orchestrator changes the contract from a checkout that is not the task's worktree")
        }
        foreach ($machine in @($outside | Where-Object { $p = $_; $scope.folders | Where-Object { $p.Equals("$_/contract.json", [StringComparison]::OrdinalIgnoreCase) } })) {
            $outside = @($outside | Where-Object { $_ -ne $machine })
            if ($null -eq (Get-GitText -RepoRoot $RepoRoot -Spec "HEAD:$machine")) { continue }
            $errors.Add("staged change to $machine - it holds the writes, accept commands and updates_docs this task is held to, so the task cannot change it. Unstage it; the orchestrator changes it from another checkout")
        }
        if ($outside.Count -gt 0) {
            $why = if ($scope.invalid) { "its contract cannot be parsed ($($scope.invalid)); fix $($scope.contract) first" } else { "writes: $($scope.writes -join ', ')" }
            $errors.Add("staged outside the writes of $($scope.paths -join ', '): $($outside -join ', ') - $why. Unstage them, or ask for the scope under '## Scope request' in the task's REPORT.md")
        }
    }
    $added = @(Get-StagedAddedLines -RepoRoot $RepoRoot)
    foreach ($hit in @(Find-Secrets $added)) { $errors.Add($hit) }
    foreach ($item in @(Find-BlockedLiterals -RepoRoot $RepoRoot -Added $added)) { $errors.Add($item) }
    foreach ($item in @(Get-StagedKnowledgeErrors -RepoRoot $RepoRoot -Staged $staged -TaskHeld:($held.Count -gt 0))) { $errors.Add($item) }
    $stale = Get-StaleIndexWarning -Staged $staged -TaskHeld:($held.Count -gt 0)
    if ($stale) { $warnings.Add($stale) }
    $content = Test-CommitContent -RepoRoot $RepoRoot -Paths $staged -Message (Read-CommitMessage $MessageFile)
    foreach ($item in $content.errors) { $errors.Add($item) }
    foreach ($item in $content.warnings) { $warnings.Add($item) }
    [pscustomobject]@{ passed = $errors.Count -eq 0; staged = $staged.Count; errors = @($errors); warnings = @($warnings) }
}

# CI: every commit in a range, by what it changed and what its message says. Task scopes and the knowledge checks
# belong to the working tree, so doctor and tasks check -Execute cover them there.
function Test-CommitRange {
    param([Parameter(Mandatory)][string] $RepoRoot, [Parameter(Mandatory)][string] $Range)
    $commits = @(Invoke-Native { & git -C $RepoRoot rev-list --reverse --no-merges $Range 2>$null })
    if ($LASTEXITCODE -ne 0) { throw "git could not list the commits in '$Range'" }
    $errors = [System.Collections.Generic.List[string]]::new()
    $warnings = [System.Collections.Generic.List[string]]::new()
    foreach ($c in $commits) {
        $short = "$c".Substring(0, 9)
        $paths = @(Invoke-Native { & git -C $RepoRoot -c core.quotepath=off diff-tree -r --no-commit-id --name-only --no-renames $c 2>$null } | Where-Object { $_ })
        $message = (@(Invoke-Native { & git -C $RepoRoot log -1 --format=%B $c 2>$null }) -join "`n").Trim()
        $added = @(ConvertFrom-AddedLines @(Invoke-Native { & git -C $RepoRoot -c core.quotepath=off show --format= --no-color --no-ext-diff -U0 $c 2>$null }))
        foreach ($hit in @(Find-Secrets $added)) { $errors.Add("${short}: $hit") }
        foreach ($item in @(Find-BlockedLiterals -RepoRoot $RepoRoot -Added $added)) { $errors.Add("${short}: $item") }
        $content = Test-CommitContent -RepoRoot $RepoRoot -Paths $paths -Message $message
        foreach ($item in $content.errors) { $errors.Add("${short}: $item") }
        foreach ($item in $content.warnings) { $warnings.Add("${short}: $item") }
    }
    [pscustomobject]@{ passed = $errors.Count -eq 0; commits = $commits.Count; errors = @($errors); warnings = @($warnings) }
}

function Get-CommitHookPath {
    param([Parameter(Mandatory)][string] $RepoRoot, [Parameter(Mandatory)][string] $Name)
    $hooks = Invoke-Native { & git -C $RepoRoot rev-parse --git-path hooks 2>$null }
    if ($LASTEXITCODE -ne 0 -or -not $hooks) { return $null }
    Join-Path (Get-FullPath "$hooks".Trim() $RepoRoot) $Name
}

function Test-CommitHookInstalled {
    param([Parameter(Mandatory)][string] $RepoRoot)
    $path = Get-CommitHookPath -RepoRoot $RepoRoot -Name 'commit-msg'
    $path -and (Test-Path -LiteralPath $path) -and ((Read-TextFile $path) -match [regex]::Escape($script:CommitHookMarker))
}

# A linked worktree runs the hooks of the clone's shared hooks folder unless core.hooksPath points into its own git dir.
function Get-SharedHooksNote {
    param([Parameter(Mandatory)][string] $RepoRoot)
    $gitDir = "$(Invoke-Native { & git -C $RepoRoot rev-parse --absolute-git-dir 2>$null })".Trim()
    $common = "$(Invoke-Native { & git -C $RepoRoot rev-parse --path-format=absolute --git-common-dir 2>$null })".Trim()
    if (-not $gitDir -or -not $common -or (Get-FullPath $gitDir $RepoRoot) -eq (Get-FullPath $common $RepoRoot)) { return $null }
    $hooks = Get-CommitHookPath -RepoRoot $RepoRoot -Name 'commit-msg'
    if ($hooks -and (Get-FullPath (Split-Path $hooks) $RepoRoot).StartsWith((Get-FullPath $gitDir $RepoRoot), [StringComparison]::OrdinalIgnoreCase)) { return $null }
    "this is a linked worktree, and the commit hooks sit in the clone's shared hooks folder ($((Split-Path $hooks) -replace '\\', '/')), so every worktree of the clone runs them: in a tree without the kit they exit at once and check nothing, in one with the kit they check that tree's own commit. To give this worktree its own hooks, run workflow.ps1 commit-hook install -LocalHooks"
}

# A line for doctor and the brief: what the commit check enforces reaches no commit made in this clone.
function Get-CommitHookWarning {
    param([Parameter(Mandatory)][string] $RepoRoot)
    if (Test-CommitHookInstalled -RepoRoot $RepoRoot) { return $null }
    $null = Invoke-Native { & git -C $RepoRoot rev-parse --is-inside-work-tree 2>$null }
    if ($LASTEXITCODE -ne 0) { return $null }
    if (@(Get-TaskWriteScopes -RepoRoot $RepoRoot).Count -gt 0) {
        return 'tasks are active but this clone has no commit hook, so a shell write or an agent without hooks reaches a commit unchecked - run workflow.ps1 commit-hook install'
    }
    'this clone has no commit hook, so protected paths, credentials and decisions/ are checked only in CI - run workflow.ps1 commit-hook install'
}

# Into the clone's hooks folder (shared by every worktree, or core.hooksPath when set), as commit-msg: it sees the staged
# change and the message. A commit-msg hook that is not this kit's stays untouched; the line to add is printed. A
# pre-commit hook an earlier kit installed is removed, so the check does not run twice.
function Install-CommitHook {
    param([Parameter(Mandatory)][string] $RepoRoot, [switch] $LocalHooks)

    if ($LocalHooks) { Set-WorktreeHooksPath -RepoRoot $RepoRoot }

    $path = Get-CommitHookPath -RepoRoot $RepoRoot -Name 'commit-msg'
    if (-not $path) { throw 'not a git work tree: there is no commit to guard' }
    $call = 'sh "$(git rev-parse --show-toplevel)/.claude/scripts/workflow/workflow" commit-check -MessageFile "$1"'
    if ((Test-Path -LiteralPath $path) -and -not ((Read-TextFile $path) -match [regex]::Escape($script:CommitHookMarker))) {
        throw "$path already exists and is not this kit's; add this line to it instead: $call"
    }
    $body = @(
        '#!/bin/sh'
        "# ${script:CommitHookMarker}: protected paths, credentials, decisions/ and task write scopes, for every committer."
        'root=$(git rev-parse --show-toplevel) || exit 1'
        '# The hooks folder is shared by every worktree of the clone; one on an older kit has no commit-check -MessageFile.'
        '[ -f "$root/.claude/scripts/workflow/checks/CheckRunner.ps1" ] || exit 0'
        'exec sh "$root/.claude/scripts/workflow/workflow" commit-check -MessageFile "$1"'
    ) -join "`n"
    New-Item -ItemType Directory -Path (Split-Path $path) -Force | Out-Null
    Write-TextFile $path "$body`n"
    if (-not (Test-OnWindows)) { & chmod +x $path }
    $pre = Join-Path (Split-Path $path) 'pre-commit'
    $note = $null
    if ((Test-Path -LiteralPath $pre) -and -not ((Read-TextFile $pre) -match [regex]::Escape($script:IndexHookMarker))) {
        if ((Read-TextFile $pre) -match [regex]::Escape($script:CommitHookMarker)) { Remove-Item -LiteralPath $pre } else { $note = "$pre is not this kit's, so a stale generated index is only warned about at commit; add this line to it to rebuild it there: sh `"`$(git rev-parse --show-toplevel)/.claude/scripts/workflow/workflow`" refresh-index || true" }
    }
    if (-not $note) {
        $pbody = @(
            '#!/bin/sh'
            "# ${script:IndexHookMarker}: a stale generated index is rebuilt and staged so this commit carries it. Never refuses."
            'root=$(git rev-parse --show-toplevel) || exit 0'
            '[ -f "$root/.claude/scripts/workflow/checks/CheckRunner.ps1" ] || exit 0'
            'sh "$root/.claude/scripts/workflow/workflow" refresh-index || true'
            'exit 0'
        ) -join "`n"
        Write-TextFile $pre "$pbody`n"
        if (-not (Test-OnWindows)) { & chmod +x $pre }
    }
    if ($note) { Write-Host $note -ForegroundColor Yellow }
    $shared = if ($LocalHooks) { 'core.hooksPath is local to this worktree: hooks in the clone''s shared folder, other tools'' included, do not run here' } else { Get-SharedHooksNote -RepoRoot $RepoRoot }
    [pscustomobject]@{ installed = $path -replace '\\', '/'; note = $shared }
}

# Only on request: the hooks folder moves into this worktree's git dir, so the other worktrees keep what they have.
# extensions.worktreeConfig is a clone-wide switch; it changes nothing until a worktree sets a value of its own.
function Set-WorktreeHooksPath {
    param([Parameter(Mandatory)][string] $RepoRoot)
    $gitDir = "$(Invoke-Native { & git -C $RepoRoot rev-parse --absolute-git-dir 2>$null })".Trim()
    $common = "$(Invoke-Native { & git -C $RepoRoot rev-parse --path-format=absolute --git-common-dir 2>$null })".Trim()
    if (-not $gitDir -or (Get-FullPath $gitDir $RepoRoot) -eq (Get-FullPath $common $RepoRoot)) { throw '-LocalHooks is for a linked worktree (git worktree add); this work tree owns the clone''s hooks folder, so there is nothing to separate' }
    & git -C $RepoRoot config extensions.worktreeConfig true
    & git -C $RepoRoot config --worktree core.hooksPath "$($gitDir -replace '\\', '/')/hooks"
    if ($LASTEXITCODE -ne 0) { throw 'git could not set core.hooksPath for this worktree' }
}
