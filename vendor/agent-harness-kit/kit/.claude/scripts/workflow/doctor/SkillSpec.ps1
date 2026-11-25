# Every SKILL.md the runtimes load from this repository, against the Agent Skills specification
# (https://agentskills.io/specification). A skill whose name or description breaks it is skipped or never chosen by
# some runtime, silently. Fields the spec does not define (Claude Code's own) are allowed.

$script:SkillFolders = @('.claude/skills', '.agents/skills', '.codex/skills')

# Top-level `key: value` pairs of a YAML front matter; a `>` or `|` block takes the indented lines under it.
function Read-SkillFrontMatter {
    param([Parameter(Mandatory)][string] $Text)

    $match = [regex]::Match($Text, '\A\uFEFF?---\r?\n(?<body>.*?)\r?\n---\s*(\r?\n|\z)', 'Singleline')
    if (-not $match.Success) { return $null }
    $fields = [ordered]@{}
    $key = $null
    foreach ($line in ($match.Groups['body'].Value -split '\r?\n')) {
        if ($line -match '^(?<k>[A-Za-z0-9_-]+):\s*(?<v>.*)$') {
            $key = $Matches.k
            $value = $Matches.v.Trim()
            $fields[$key] = if ($value -match '^[>|][+-]?$') { '' } else { $value -replace '^"(.*)"$', '$1' -replace "^'(.*)'$", '$1' }
        }
        elseif ($key -and $line -match '^\s+\S') {
            $fields[$key] = ("$($fields[$key]) $($line.Trim())").Trim()
        }
    }
    $fields
}

function Test-SkillSpec {
    $root = Get-RepoRoot
    $errors = [System.Collections.Generic.List[string]]::new()
    $checked = 0
    foreach ($folder in $script:SkillFolders) {
        $base = Join-Path $root $folder
        if (-not (Test-Path $base)) { continue }
        foreach ($dir in (Get-ChildItem -LiteralPath $base -Directory | Sort-Object Name)) {
            $file = Join-Path $dir.FullName 'SKILL.md'
            if (-not (Test-Path -LiteralPath $file)) { continue }
            $checked++
            $at = "$folder/$($dir.Name)/SKILL.md"
            $fields = Read-SkillFrontMatter -Text (Get-Content -Encoding UTF8 -Raw -LiteralPath $file)
            if ($null -eq $fields) { $errors.Add("${at}: no YAML front matter - a runtime cannot read its name or description"); continue }
            $name = "$($fields['name'])"
            if (-not $name) { $errors.Add("${at}: 'name' is missing") }
            elseif ($name.Length -gt 64 -or $name -cnotmatch '^[a-z0-9]+(-[a-z0-9]+)*$') { $errors.Add("${at}: name '$name' must be 1-64 lowercase letters, digits and single hyphens, not starting or ending with one") }
            elseif ($name -cne $dir.Name) { $errors.Add("${at}: name '$name' must equal its folder name '$($dir.Name)'") }
            $description = "$($fields['description'])"
            if (-not $description) { $errors.Add("${at}: 'description' is missing or empty - nothing tells an agent when to use it") }
            elseif ($description.Length -gt 1024) { $errors.Add("${at}: description is $($description.Length) characters; the limit is 1024") }
            if ($fields.Contains('compatibility') -and ("$($fields['compatibility'])".Length -lt 1 -or "$($fields['compatibility'])".Length -gt 500)) {
                $errors.Add("${at}: compatibility must be 1-500 characters")
            }
        }
    }
    [pscustomobject]@{ errors = @($errors); checked = $checked }
}
