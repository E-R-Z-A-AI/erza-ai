# `tasks new`: one task folder copied from _TEMPLATE with its ids, title and branch name filled in, so no T-000 is left behind.

function Get-TaskSlug([string] $Title) {
    $slug = ($Title.ToLowerInvariant() -replace '[^a-z0-9]+', '-').Trim('-')
    if ($slug.Length -gt 40) { $slug = $slug.Substring(0, 40).Trim('-') }
    if ($slug) { $slug } else { 'task' }
}

function New-TaskFromTemplate {
    param([Parameter(Mandatory)][string] $RepoRoot, [string] $Id, [string] $Title)

    if ($Id -notmatch '^(S-\d+)/(T-\d+)$') { throw 'tasks new needs an id like S-001/T-001 and a title: tasks new S-001/T-001 "what changes"' }
    $scope = $Matches[1]; $task = $Matches[2]
    if (-not $Title -or $Title -match '[\r\n]') { throw 'tasks new needs a one-line title: tasks new S-001/T-001 "what changes"' }
    $tasksRoot = Get-TasksRoot -RepoRoot $RepoRoot
    $template = Join-Path $tasksRoot '_TEMPLATE'
    if (-not (Test-Path -LiteralPath $template)) { throw "no template at $template; run the installer (-Update) to restore it" }

    $taken = @(Get-ChildItem -LiteralPath $tasksRoot -Directory -Recurse | Where-Object {
            $_.FullName -notmatch '[\/]_TEMPLATE([\/]|$)' -and $_.Name -match "^$task(-|$)" -and $_.Parent.Name -match "^$scope(-|$)" })
    if ($taken.Count) { throw "$scope/$task already exists: $(($taken | ForEach-Object { (Get-RelativePath $RepoRoot $_.FullName).Replace('\', '/') }) -join ', ')" }

    $scopeFolder = @(Get-ChildItem -LiteralPath $tasksRoot -Directory | Where-Object { $_.Name -match "^$scope(-|$)" } | Sort-Object Name | Select-Object -First 1)
    $scopePath = if ($scopeFolder.Count) { $scopeFolder[0].FullName } else { Join-Path $tasksRoot $scope }
    $slug = Get-TaskSlug $Title
    $folder = Join-Path $scopePath "$task-$slug"
    New-Item -ItemType Directory -Path $folder -Force | Out-Null

    $files = foreach ($file in Get-ChildItem -LiteralPath $template -File) {
        $text = Read-TextFile $file.FullName
        $text = $text.Replace('{T-000}-{name}', "$task-$slug").Replace('{T-000}', $task).Replace('{S-000}', $scope).Replace('{title}', $Title)
        if ($file.Name -eq 'CONTRACT.md') {
            $text = $text -replace '(?m)^id: T-000', "id: $task" -replace '(?m)^scope: S-000', "scope: $scope"
            $text = $text -replace '(?m)^title:.*$', ('title: ' + $Title.Replace('$', '$$'))
        }
        Write-TextFile (Join-Path $folder $file.Name) $text
        $file.Name
    }
    [pscustomobject]@{ id = "$scope/$task"; folder = (Get-RelativePath $RepoRoot $folder).Replace('\', '/'); files = @($files); next = 'Fill in the {placeholders}, then run: workflow tasks check' }
}
