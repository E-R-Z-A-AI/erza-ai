import type { Config } from '../../../shared/config.ts';
import { resolveExecutable } from '../../../shared/executables.ts';
import { agentEnvFrom } from './agent-env.ts';
import { createAcpProvider } from './acp.ts';
import { createClaudeProvider } from './claude.ts';
import { createCliProviders } from './cli-providers.ts';
import { createCodexProvider } from './codex.ts';
import type { ProviderAdapter } from './types.ts';

// The one place that lists the built-in runtimes. A new runtime is a new adapter file and one line here.
export function createProviders(config: Config): ProviderAdapter[] {
  const limits = { outputChars: config.eventOutputChars, summaryChars: config.eventSummaryChars };
  const agentEnv = agentEnvFrom(config);
  return [
    createClaudeProvider({ afterResultMs: config.claudeAfterResultMs, hookTimeoutSec: config.claudeHookTimeoutSec, bashTimeoutMs: config.claudeBashTimeoutMs, bashMaxTimeoutMs: config.claudeBashMaxTimeoutMs, agentEnv, executable: () => resolveExecutable(config.claudePath, 'claude'), model: config.claudeModel, fallbackModels: config.claudeModels, studyTools: config.claudeStudyTools, limits, listTimeoutMs: config.probeTimeoutMs, stopGraceMs: config.shutdownGraceMs, inheritEndpoint: config.claudeInheritEndpoint, effort: config.claudeEffort, settingSources: config.claudeSettingSources, unattendedSettingSources: config.claudeUnattendedSettingSources, blockCompact: config.handoffBlockCompact, mcpConfigDir: config.claudeMcpConfigDir }),
    createCodexProvider({ agentEnv, executable: () => resolveExecutable(config.codexPath, 'codex'), model: config.codexModel, fallbackModels: config.codexModels, limits, transport: config.codexTransport, startupTimeoutMs: config.probeTimeoutMs, stopGraceMs: config.shutdownGraceMs, clientName: config.mcpClientName, policy: { home: config.codexPolicyHome, places: config, workspaceNetwork: config.codexOwnSandboxNetwork, pathLimit: config.codexPolicyPathLimit } }),
    ...createCliProviders(config),
    createAcpProvider({ agentEnv, limits, startupTimeoutMs: config.probeTimeoutMs, stopGraceMs: config.shutdownGraceMs, clientName: config.mcpClientName, commands: { max: config.acpCommandsMax, nameChars: config.acpCommandNameChars } }),
  ];
}

export type { AccountState, ApprovalDecision, McpLaunch, SandboxPrep, TurnSandbox, ModelChoice, ModelList, ProfileLaunch, ProviderAdapter, SessionGrant, SessionSkill, TurnContext } from './types.ts';
