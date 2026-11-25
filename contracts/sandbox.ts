export const AGENT_SANDBOX_MODES = ['off', 'preferred', 'required'] as const;
export type AgentSandboxMode = (typeof AGENT_SANDBOX_MODES)[number];
export const AGENT_SANDBOX_SCOPES = ['risky', 'all'] as const;
export type AgentSandboxScope = (typeof AGENT_SANDBOX_SCOPES)[number];
export type SandboxBackend = 'mxc' | 'codex';

// active: the turn ran inside the sandbox. note: why it did not, or what the sandbox limits. quiet: it was outside the scope, so nothing is shown.
// chosen: the person ran this session without isolation themselves.
export interface SandboxStamp { mode: AgentSandboxMode; active: boolean; backend: SandboxBackend | null; note: string; quiet?: boolean; chosen?: boolean }
export interface RuntimeSandbox { available: boolean; backend: SandboxBackend | null; reason: string }
// A hook the session's runtime would run that cannot start inside isolation. powershell: the same hook for PowerShell, when ERZA can write one.
// ref: where it sits in its file (event/group/hook), to convert it.
export interface BlockedHook { ref: string; event: string; command: string; source: 'user' | 'project'; file: string; reason: string; powershell: string | null }
// isolate: this session would start isolated. hooks: what would then fail and stop its turns.
export interface IsolationCheck { isolate: boolean; hooks: BlockedHook[] }
// unattendedRequired: from unattendedRequiredFrom (a local date) an unattended run that writes starts only inside the sandbox.
export interface SandboxStatus { mode: AgentSandboxMode; scope: AgentSandboxScope; unattendedRequiredFrom: string; unattendedRequired: boolean; claude: RuntimeSandbox; codex: RuntimeSandbox }
