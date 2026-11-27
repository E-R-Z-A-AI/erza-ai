import path from 'node:path';
import { findOnPath } from '../executables.ts';
import { note, flag, choice, int, list, type ConfigContext } from './parse.ts';

export interface AgentsConfig {
  pwsh: string;
  git: string;
  claudePath: string | null;
  codexPath: string | null;
  claudeModel: string | null;
  codexModel: string | null;
  claudeModels: string[];
  claudeInheritEndpoint: boolean;
  claudeSettingSources: ('user' | 'project' | 'local')[] | null;
  claudeUnattendedSettingSources: ('user' | 'project' | 'local')[] | null;
  claudeEffort: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | null;
  claudeAfterResultMs: number;
  claudeHookTimeoutSec: number;
  claudeBashTimeoutMs: number;
  claudeBashMaxTimeoutMs: number;
  claudeStudyTools: string[];
  codexModels: string[];
  agentModelsCacheMs: number;
  agentModelsRetryMs: number;
  agentProbeTimeoutMs: number;
  agentToolProbeTimeoutMs: number;
  agentToolProbeMaxTokens: number;
  agentProfileLimit: number;
  agentFieldChars: number;
  agentDiscoverLocal: boolean;
  agentLocalMinContext: number;
  agentLocalCodexHome: string;
  agentOllamaContext: number;
  claudeMcpConfigDir: string;
  codexTransport: 'app-server' | 'sdk';
  codexPolicyHome: string;
  codexWorkspaceNetwork: boolean;
  codexOwnSandboxNetwork: boolean;
  codexPolicyPathLimit: number;
  defaultAgent: string;
  defaultMode: string;
}

// Unset: Claude Code loads all its settings, as in a terminal. 'none' loads no settings file at all.
function settingSources(raw: string | undefined, name: string): ('user' | 'project' | 'local')[] | null {
  if (raw === undefined || raw.trim() === '') return null;
  if (raw.trim() === 'none') return [];
  const out = list(raw);
  const bad = out.filter((s) => !['user', 'project', 'local'].includes(s));
  if (bad.length) throw new Error(`${name} takes user, project, local or none, got '${bad.join(',')}'`);
  return out as ('user' | 'project' | 'local')[];
}

function transport(raw: string | undefined): 'app-server' | 'sdk' {
  note('ACC_CODEX_TRANSPORT', 'choice', 'app-server', ['app-server', 'sdk']);
  if (raw === undefined || raw === '' || raw === 'app-server') return 'app-server';
  if (raw === 'sdk') return 'sdk';
  throw new Error(`ACC_CODEX_TRANSPORT must be app-server or sdk, got '${raw}'`);
}

// Set by AWS, ECS, Google Cloud, Azure App Service and Kubernetes: a host whose metadata address a command could reach.
const CLOUD_HOST = ['AWS_EXECUTION_ENV', 'ECS_CONTAINER_METADATA_URI', 'ECS_CONTAINER_METADATA_URI_V4', 'GOOGLE_CLOUD_PROJECT', 'WEBSITE_INSTANCE_ID', 'KUBERNETES_SERVICE_HOST'];

export function agentsConfig(env: NodeJS.ProcessEnv, { dataDir }: ConfigContext): AgentsConfig {
  return {
    // Windows PowerShell 5.1 ships with Windows; PowerShell 7 wins when it is installed.
    pwsh: env.ACC_PWSH ?? (process.platform === 'win32' && !findOnPath('pwsh') ? 'powershell.exe' : 'pwsh'),
    git: env.ACC_GIT ?? 'git',
    claudePath: env.ACC_CLAUDE_PATH ?? null,
    codexPath: env.ACC_CODEX_PATH ?? null,
    claudeModel: env.ACC_CLAUDE_MODEL ?? null,
    codexModel: env.ACC_CODEX_MODEL ?? null,
    // Used only when the runtime cannot list its models itself.
    claudeModels: list(env.ACC_CLAUDE_MODELS),
    claudeInheritEndpoint: flag(env, 'ACC_CLAUDE_INHERIT_ENDPOINT', false),
    claudeSettingSources: settingSources(env.ACC_CLAUDE_SETTING_SOURCES, 'ACC_CLAUDE_SETTING_SOURCES'),
    // The person's own hooks and CLAUDE.md stay out of a run nobody watches.
    claudeUnattendedSettingSources: settingSources(env.ACC_CLAUDE_UNATTENDED_SETTING_SOURCES ?? 'project,local', 'ACC_CLAUDE_UNATTENDED_SETTING_SOURCES'),
    claudeAfterResultMs: int(env, 'ACC_CLAUDE_AFTER_RESULT_MS', 120_000, 1_000),
    claudeHookTimeoutSec: int(env, 'ACC_CLAUDE_HOOK_TIMEOUT_SEC', 30, 1),
    claudeBashTimeoutMs: int(env, 'ACC_CLAUDE_BASH_TIMEOUT_MS', 300_000, 1_000),
    claudeBashMaxTimeoutMs: int(env, 'ACC_CLAUDE_BASH_MAX_TIMEOUT_MS', 1_800_000, 1_000),
    claudeEffort: (() => { const e = choice(env, 'ACC_CLAUDE_EFFORT', ['', 'low', 'medium', 'high', 'xhigh', 'max'] as const, ''); return e || null; })(),
    claudeStudyTools: (env.ACC_CLAUDE_STUDY_TOOLS ?? 'Read,Glob,Grep').split(',').map((t) => t.trim()).filter(Boolean),
    codexModels: list(env.ACC_CODEX_MODELS),
    agentModelsCacheMs: int(env, 'ACC_AGENT_MODELS_CACHE_MS', 21_600_000),
    agentModelsRetryMs: int(env, 'ACC_AGENT_MODELS_RETRY_MS', 600_000),
    agentProbeTimeoutMs: int(env, 'ACC_AGENT_PROBE_TIMEOUT_MS', 3_000),
    // A local model may first have to load, so its one tool-call test gets far longer than a listing.
    agentToolProbeTimeoutMs: int(env, 'ACC_AGENT_TOOL_PROBE_TIMEOUT_MS', 120_000),
    agentToolProbeMaxTokens: int(env, 'ACC_AGENT_TOOL_PROBE_MAX_TOKENS', 1_024),
    agentProfileLimit: int(env, 'ACC_AGENT_PROFILE_LIMIT', 50),
    agentFieldChars: int(env, 'ACC_AGENT_FIELD_CHARS', 500),
    agentDiscoverLocal: flag(env, 'ACC_AGENT_DISCOVER_LOCAL', true),
    // Codex's requests to a local model measured 4.8k tokens at the start, 10.6k at the median, 21.7k at most (docs/agent-routing.md).
    agentLocalMinContext: int(env, 'ACC_AGENT_LOCAL_MIN_CONTEXT', 32_768),
    // Empty: the person's own Codex home, whose MCP servers, skills and plugins made each request 112k tokens here.
    agentOllamaContext: Math.max(0, Number(env.ACC_AGENT_OLLAMA_CONTEXT ?? 32_768) || 0),
    agentLocalCodexHome: env.ACC_AGENT_LOCAL_CODEX_HOME ?? path.join(dataDir, 'codex-local'),
    claudeMcpConfigDir: env.ACC_CLAUDE_MCP_CONFIG_DIR ?? path.join(dataDir, 'mcp-config'),
    codexTransport: transport(env.ACC_CODEX_TRANSPORT),
    codexPolicyHome: env.ACC_CODEX_POLICY_HOME ?? path.join(dataDir, 'codex-policy'),
    codexPolicyPathLimit: int(env, 'ACC_CODEX_POLICY_PATH_LIMIT', 400),
    // On inside ERZA's Codex profile, which denies sign-ins, ERZA's data and other projects; Codex's own sandbox reads the whole disk, so it stays off there.
    codexWorkspaceNetwork: flag(env, 'ACC_CODEX_WORKSPACE_NETWORK', !CLOUD_HOST.some((name) => env[name])),
    codexOwnSandboxNetwork: flag(env, 'ACC_CODEX_OWN_SANDBOX_NETWORK', false),
    // Checked against the agents and their modes where they are set, not here: config knows no runtime.
    defaultAgent: env.ACC_DEFAULT_AGENT ?? '',
    defaultMode: env.ACC_DEFAULT_MODE ?? '',
  };
}
