# Rust: a `path =` dependency of a package, or `x.workspace = true` where the workspace root gives x a path.
# `[lib]` and `[[bin]]` also carry `path =`; only dependency tables count.

function Read-CargoProjects {
    param($Config, [string] $Root, [string[]] $Files)

    $manifests = @($Files | Where-Object { $_ -match '(^|/)Cargo\.toml$' })
    if ($manifests.Count -eq 0) { return $null }

    $byDirectory = @{}
    foreach ($file in $manifests) {
        $entries = @(Get-TomlEntries "$Root/$file")
        $directory = Get-ManifestDirectory $file
        $byDirectory[$directory] = [pscustomobject]@{
            path         = "$Root/$file"
            directory    = $directory
            isPackage    = @($entries | Where-Object { $_.table -eq 'package' }).Count -gt 0
            isWorkspace  = @($entries | Where-Object { $_.table -eq 'workspace' -or $_.table -like 'workspace.*' }).Count -gt 0
            dependencies = Get-TomlDependencies -Entries $entries -TablePattern '(^|\.)(dev-|build-)?dependencies$'
        }
    }

    $records = foreach ($manifest in @($byDirectory.Values | Where-Object { $_.isPackage })) {
        $workspace = Find-NearestManifest -ByDirectory $byDirectory -Directory $manifest.directory -Test { param($m) $m.isWorkspace }
        $references = foreach ($dependency in $manifest.dependencies) {
            if ($dependency.table -eq 'workspace.dependencies') { continue }
            if ($dependency.path) { Resolve-LocalPath $Root $manifest.directory $dependency.path; continue }
            if (-not $dependency.workspace -or -not $workspace) { continue }
            $shared = @($workspace.dependencies | Where-Object { $_.table -eq 'workspace.dependencies' -and $_.name -eq $dependency.name -and $_.path })
            if ($shared.Count) { Resolve-LocalPath $Root $workspace.directory $shared[0].path }
        }
        [pscustomobject]@{ path = $manifest.path; references = @($references) }
    }
    , @($records)
}
