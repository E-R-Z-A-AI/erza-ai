$script:ContextConfigPath = Join-Path $PSScriptRoot '..\..\..\..\.agents\harness\context.json'

function Import-ContextConfig {
    Get-Content -Encoding UTF8 -Raw $script:ContextConfigPath | ConvertFrom-Json
}

function Get-RepositoryRoot {
    (Resolve-Path (Join-Path $PSScriptRoot '..\..\..\..')).Path
}
