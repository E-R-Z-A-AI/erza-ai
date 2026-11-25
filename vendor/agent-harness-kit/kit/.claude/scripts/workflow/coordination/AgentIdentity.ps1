# Who is acting, recorded in claims, accept evidence and verification runs. A launcher that starts sessions sets
# HARNESS_AGENT, HARNESS_MODEL, HARNESS_SESSION and HARNESS_PARENT; without them the runtime's own marker and the OS
# user stand in, and two unidentified sessions on one machine look like one agent.

function Get-AgentIdentity {
    param([string] $SessionId)

    $agent = $env:HARNESS_AGENT
    if (-not $agent) { $agent = if ($env:CLAUDECODE) { 'claude-code' } else { 'unknown' } }
    [pscustomobject]@{
        agent   = $agent
        model   = if ($env:HARNESS_MODEL) { $env:HARNESS_MODEL } else { $null }
        session = if ($env:HARNESS_SESSION) { $env:HARNESS_SESSION } elseif ($SessionId) { $SessionId } else { $null }
        parent  = if ($env:HARNESS_PARENT) { $env:HARNESS_PARENT } else { $null }
        user    = "$([Environment]::UserName)@$([Environment]::MachineName)"
    }
}

function Format-AgentIdentity {
    param($Identity)
    if (-not $Identity) { return 'an unrecorded agent' }
    $parts = @($Identity.agent)
    if ($Identity.model) { $parts += "model $($Identity.model)" }
    if ($Identity.session) { $parts += "session $($Identity.session)" }
    if ($Identity.parent) { $parts += "parent $($Identity.parent)" }
    "$($parts -join ', ') ($($Identity.user))"
}

# Sessions decide when both carry one; otherwise the same agent name under the same OS user is the same holder.
function Test-SameAgent {
    param($A, $B)
    if (-not $A -or -not $B) { return $false }
    if ($A.session -or $B.session) { return [bool]($A.session -and $A.session -eq $B.session) }
    $A.agent -eq $B.agent -and $A.user -eq $B.user
}
