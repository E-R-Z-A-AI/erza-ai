import type { TaskKind } from './auto.ts';
import type { EffortProfile, ProviderProtocol } from './models.ts';
import type { ToolInfo, ToolStatus } from './report.ts';

// dangerous: the runtime acts without asking anyone; starting or continuing in it needs confirmDangerous.
// projectOptIn: the project must also allow it (Project.fullAccess), off by default.
// asks: in this mode every call beyond reading comes to ERZA, unless the runtime's own settings already allow it.
// ownShell: the mode runs some commands itself without asking, so a persona that denies the shell cannot use it.
// unsandboxed: the mode runs with no OS sandbox, so it is refused when the sandbox is required. needsSandbox: the mode never asks and relies on the sandbox, so it is refused without one.
// unchecked: what the runtime may still do in this mode that ERZA cannot check; shown where the mode is picked and while it runs, and routing keeps read-only work away from it.
export interface ProviderMode { value: string; label: string; note: string; dangerous?: boolean; projectOptIn?: boolean; asks?: boolean; ownShell?: boolean; unsandboxed?: boolean; needsSandbox?: boolean; unchecked?: string }
// mcp: the adapter hands the project's enabled MCP connections to the runtime for the session.
// skillAllowlist: the runtime itself can be limited to the skills chosen for a session, so it lists and opens no others.
// mcpOnlyProject: the runtime can be limited to the project's enabled MCP connections; otherwise it also loads its own.
export interface ProviderCapabilities { approvals: boolean; resume: boolean; cancel: boolean; hookEvents: boolean; mcp?: boolean; skillAllowlist?: boolean; mcpOnlyProject?: boolean; compact?: boolean; floorsTools?: boolean;
  // forcesAsk: ERZA can make it send every call above read to the person, whatever the runtime's own settings allow.
  forcesAsk?: boolean }
// mode: the one study mode runs in, null when the runtime has no such mode. enforced: the runtime cannot be made to load the project's own settings or write; limit says what ERZA cannot hold back.
export interface StudySupport { mode: string | null; enforced: boolean; limit: string }
export interface ProviderDescriptor {
  id: string;
  name: string;
  modes: ProviderMode[];
  defaultMode: string;
  capabilities: ProviderCapabilities;
  notes: string[];
  notice: { title: string; text: string } | null;
  study?: StudySupport;
}
// executable is null when none is configured or on PATH and the SDK's own binary is used, described by bundled.
export const AGENT_RUNTIMES = ['claude', 'codex', 'gemini', 'agy', 'grok', 'acp'] as const;
export type AgentRuntime = (typeof AGENT_RUNTIMES)[number];
// A runtime with a model and its settings, chosen by id when a session starts. model null: the runtime's own default.
// local: its model runs on this computer. problem: why it cannot be used now, or what it could not check.
// service: the provider or host a profile of the person's own sends its requests to; null for the runtime's own service or an ACP program.
// discovered: a tool-capable chat model found on a local model server, listed without being added by hand.
// older: a pinned model version of a runtime that also lists named aliases (a model id without a digit); the aliases are the current ones.
// probe: the last tool test of this model at this address, kept across restarts; absent when it was never run.
export interface AgentProfile { id: string; label: string; runtime: AgentRuntime; model: string | null; local: boolean; service: string | null; description: string; modes: ProviderMode[]; available: boolean; problem: string | null; builtin: boolean; discovered?: boolean; older?: boolean; probe?: AgentProbeRecord }
// One tool-call request, to learn whether a model can drive an agent at all. context: the tokens the server gave the
// model once loaded, where the server says (Ollama does); an agent's first request alone can need more.
export interface AgentProbeResponse { ok: boolean; detail: string; ms: number; context?: number }
export interface AgentProbeRecord extends AgentProbeResponse { at: string }

// The picker's groups: the runtimes' own sign-in, models on this computer, a provider of the person's own, an ACP program.
export const AGENT_GROUPS = ['subscription', 'local', 'service', 'program'] as const;
export type AgentGroup = (typeof AGENT_GROUPS)[number];
// limited: the account's usage limit is reached; until is when it is known or assumed to end. untested: a local model whose tool test has not run.
export const AGENT_STATES = ['ready', 'limited', 'signed-out', 'untested', 'test-failed', 'unavailable', 'unknown'] as const;
export type AgentStateKind = (typeof AGENT_STATES)[number];
export interface AgentState { kind: AgentStateKind; detail: string; until: string | null }
export interface AgentChoice { profile: AgentProfile; group: AgentGroup; state: AgentState }
// local: whether Auto may pick a model on this computer, and for which kinds of task.
export interface AgentChoicesResponse { choices: AgentChoice[]; auto: { order: string[]; local: boolean; localKinds: TaskKind[] }; effortProfiles: EffortProfile[] }

// What a profile on each runtime may set. endpoint null: the runtime starts a command instead of calling a model endpoint.
export interface AgentRuntimeEndpoint { protocols: ProviderProtocol[]; keyRequired: boolean; modelRequired: boolean; hint: string; modelHint: string; keyHint: string }
export interface AgentRuntimeInfo { id: AgentRuntime; label: string; endpoint: AgentRuntimeEndpoint | null }
export interface AgentProfilesResponse { profiles: AgentProfile[]; runtimes: AgentRuntimeInfo[] }
// What the person set on a profile of their own. baseUrl: another model endpoint for claude (Anthropic-compatible) or codex
// (OpenAI Responses-compatible, such as Ollama). keyEnv, envNames: names of environment variables, never their values.
// command, args: how an ACP agent starts.
// providerId: an API provider from the registry, in place of baseUrl and keyEnv typed here.
export interface AgentProfileDefinition { id: string; label: string; runtime: AgentRuntime; model: string | null; description: string; providerId: string; baseUrl: string; keyEnv: string; command: string; args: string[]; envNames: string[] }
export interface AgentProfileResponse { profile: AgentProfile; definition: AgentProfileDefinition | null }

// inUse: the person relies on this runtime (recent sessions, the new-chat default, a persona or their own profile), so it counts when missing.
export interface ProviderStatus extends ProviderDescriptor { executable: string | null; bundled: string; tool: ToolInfo; inUse: boolean }

export interface HealthResponse {
  ok: true;
  tools: ToolStatus[];
  providers: ProviderStatus[];
  limits: { maxRunningSessions: number; approvalTimeoutMs: number; handoffAt: number; handoffBlockCompact: boolean };
  newChat: NewChatDefaults;
  // The temporary Field trial page is on.
  trial: boolean;
}
// Saved as the new-chat agent, it starts chats on Auto; Auto then picks the agent and never the permission mode.
export const AUTO_AGENT = 'auto';
// What a new chat starts with, from Settings. agent: a profile id (a runtime's own default profile is the runtime id), or AUTO_AGENT; null: the first runtime.
// mode: one of that agent's modes, null for its own default. dangerous: the person confirmed this bypass when choosing it in Settings;
// a start in it still needs confirmDangerous. fallback: why a saved agent or mode was not used, to show beside the choice.
export interface NewChatDefaults { agent: string | null; mode: string | null; dangerous: boolean; fallback: string | null }
