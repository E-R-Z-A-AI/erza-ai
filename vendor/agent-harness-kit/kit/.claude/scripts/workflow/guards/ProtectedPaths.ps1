# Paths a change may touch only with the owner's approval: scopes.json `protectedPaths` ({ pattern, reason }, regexes
# on repo-relative paths), these defaults when the file names none. The commit check enforces them; the edit warning
# only mentions them.

. "$PSScriptRoot/../scopes/ScopeModel.ps1"

$script:DefaultProtectedPaths = @(
    [pscustomobject]@{ pattern = '(^|/)\.env[^/]*$'; reason = 'a secrets file' }
    [pscustomobject]@{ pattern = '(^|/)secrets/'; reason = 'a secrets directory' }
)

function Get-ProtectedPathRules {
    param($Config)
    if (-not $Config) { $Config = Import-ScopeConfig }
    if ($Config.PSObject.Properties['protectedPaths']) { @($Config.protectedPaths | Where-Object { $_.pattern }) } else { $script:DefaultProtectedPaths }
}

function Get-ProtectedReasons {
    param([Parameter(Mandatory)][string] $Relative, $Rules)
    @($Rules | Where-Object { $Relative -match $_.pattern } | ForEach-Object { $_.reason })
}
