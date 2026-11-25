# Is every hook this harness ships wired, and does every wired command reach a script?
# A hook that never fires looks exactly like one that passes: both are silent. This checks reach, not behaviour;
# whether the runtime invoked a hook is evidence only a session can produce.

$script:HarnessHooks = [ordered]@{
    'session-brief.ps1'         = 'SessionStart'
    'guard-edits.ps1'           = 'PreToolUse'
    'completion-gate.ps1'       = 'Stop'
}
$script:HookWiringFiles = [ordered]@{ '.claude' = '.claude/settings.json'; '.codex' = '.codex/hooks.json' }
$script:KnownHookEvents = @('SessionStart', 'SessionEnd', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure',
    'PermissionRequest', 'Notification', 'Stop', 'SubagentStart', 'SubagentStop', 'PreCompact', 'PostCompact')

function Test-HookWiring {
    $root = Get-RepoRoot
    $errors = [System.Collections.Generic.List[string]]::new()
    $warnings = [System.Collections.Generic.List[string]]::new()
    $commands = 0
    $reach = @{}

    foreach ($dir in $script:HookWiringFiles.Keys) {
        $relative = $script:HookWiringFiles[$dir]
        $path = Join-Path $root $relative
        if (-not (Test-Path $path)) {
            # A repo that never took the Codex half is not broken; one that has the folder and no wiring is.
            if ($dir -eq '.claude' -or (Test-Path (Join-Path $root $dir))) { $errors.Add("$relative is missing - no $dir hook runs; re-run install.ps1") }
            continue
        }
        try { $settings = Get-Content -Encoding UTF8 -Raw -LiteralPath $path | ConvertFrom-Json }
        catch { $errors.Add("$relative is not valid JSON - no $dir hook runs: $($_.Exception.Message)"); continue }
        if ($settings.PSObject.Properties['disableAllHooks'] -and $settings.disableAllHooks) { $errors.Add("$relative sets disableAllHooks - every hook is off") }

        $wired = @{}
        foreach ($entry in @($settings.hooks.PSObject.Properties)) {
            if ($script:KnownHookEvents -notcontains $entry.Name) { $warnings.Add("${relative}: '$($entry.Name)' is not a hook event this kit knows - a misspelt event never fires") }
            foreach ($group in @($entry.Value)) {
                if ($entry.Name -eq 'Stop' -and $group.PSObject.Properties['matcher'] -and $group.matcher) {
                    $warnings.Add("${relative}: Stop carries a matcher ('$($group.matcher)') - Stop has none, so it filters nothing")
                }
                foreach ($hook in @($group.hooks)) {
                    $commands++
                    $line = (@($hook.command) + @($hook.args) | Where-Object { $null -ne $_ }) -join ' '
                    if ($line -match '-File\s+\.(claude|codex)/') {
                        $errors.Add("${relative}: a hook is wired by relative path, which stops resolving once the session changes directory - run install.ps1 -Update: $line")
                    }
                    $references = @([regex]::Matches($line, '\.(?:claude|codex)/hooks/[\w.-]+\.ps1') | ForEach-Object { $_.Value })
                    foreach ($launch in [regex]::Matches($line, '(\.(?:claude|codex))/hooks/run"?\s+harness-hook\s+([\w-]+)')) {
                        if (-not (Test-Path (Join-Path $root "$($launch.Groups[1].Value)/hooks/run"))) { $errors.Add("${relative}: $($entry.Name) runs a launcher that does not exist: $($launch.Groups[1].Value)/hooks/run") }
                        $references += "$($launch.Groups[1].Value)/hooks/$($launch.Groups[2].Value).ps1"
                    }
                    foreach ($reference in $references) {
                        if (-not (Test-Path (Join-Path $root $reference))) { $errors.Add("${relative}: $($entry.Name) runs a script that does not exist: $reference") }
                        $wired["$($entry.Name)|$reference"] = $true
                    }
                }
            }
        }
        foreach ($name in $script:HarnessHooks.Keys) {
            $port = ".claude/hooks/$([IO.Path]::ChangeExtension($name, '.sh'))"
            if (-not (Test-Path (Join-Path $root $port))) { $errors.Add("$port is missing - a machine without PowerShell runs no $name; re-run install.ps1 -Update") }
            $reach["$dir|$name"] = [bool] $wired["$($script:HarnessHooks[$name])|.claude/hooks/$name"]
            if (-not $reach["$dir|$name"]) {
                $errors.Add("${relative}: .claude/hooks/$name is not wired under $($script:HarnessHooks[$name]) - it never runs; re-run install.ps1")
            }
        }
    }

    # Codex runs the same scripts through .claude/hooks/run; an earlier kit copied them into .codex/hooks/.
    if (Test-Path (Join-Path $root '.codex/hooks')) {
        $warnings.Add('.codex/hooks/ is from an earlier kit and is no longer run (Codex wires .claude/hooks/run) - re-run install.ps1 -Update to remove it')
    }

    [pscustomobject]@{
        errors   = @($errors | Sort-Object -Unique)
        warnings = @($warnings | Sort-Object -Unique)
        commands = $commands
        hooks    = @($script:HarnessHooks.Keys | ForEach-Object {
                [pscustomobject]@{ script = $_; event = $script:HarnessHooks[$_]; claude = [bool] $reach[".claude|$_"]; codex = [bool] $reach[".codex|$_"] }
            })
    }
}
