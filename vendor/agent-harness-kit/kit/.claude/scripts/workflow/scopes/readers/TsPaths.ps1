# TypeScript path aliases and project references: an edge where a tsconfig's `paths` or `references` point into another
# scope's folders. The aliases are the repository's own, so nothing is restated in scopes.json.

function Read-TsPathProjects {
    param($Config, [string] $Root, [string[]] $Files)

    $configs = @(Get-PathAliasConfigs -Root $Root -Files $Files | Where-Object { -not $_.isBase })
    if ($configs.Count -eq 0) { return $null }
    $records = foreach ($c in $configs) {
        $targets = @(foreach ($property in @($(if ($c.paths) { $c.paths.PSObject.Properties }))) {
                foreach ($target in @($property.Value)) {
                    # Everything before the first wildcard is the folder the alias opens.
                    $head = "$target" -replace '\*.*$', ''
                    if ($head) { Resolve-RootRelative $Root $c.base $head }
                }
            }) + @($c.references)
        $references = @($targets | Where-Object { $_ -and (Test-Path -LiteralPath "$Root/$_") } | ForEach-Object { "$Root/$_" })
        [pscustomobject]@{ path = "$Root/$($c.file)"; references = $references }
    }
    , @($records)
}
