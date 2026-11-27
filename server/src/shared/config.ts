import { coreConfig, type CoreConfig } from './config/core.ts';
import { recordNotes, type ConfigContext, type ConfigKey } from './config/parse.ts';
import { agentsConfig, type AgentsConfig } from './config/agents.ts';
import { sandboxConfig, type SandboxConfig } from './config/sandbox.ts';
import { personasConfig, type PersonasConfig } from './config/personas.ts';
import { cliAgentsConfig, type CliAgentsConfig } from './config/cli-agents.ts';
import { agentEnvConfig, type AgentEnvConfig } from './config/agent-env.ts';
import { agentEgressConfig, type AgentEgressConfig } from './config/agent-egress.ts';
import { policyConfig, type PolicyConfig } from './config/policy.ts';
import { sessionsConfig, type SessionsConfig } from './config/sessions.ts';
import { memoryConfig, type MemoryConfig } from './config/memory.ts';
import { projectsConfig, type ProjectsConfig } from './config/projects.ts';
import { costConfig, type CostConfig } from './config/cost.ts';
import { ladderConfig, type LadderConfig } from './config/ladder.ts';
import { documentsConfig, type DocumentsConfig } from './config/documents.ts';
import { contextConfig, type ContextConfig } from './config/context.ts';
import { artifactsConfig, type ArtifactsConfig } from './config/artifacts.ts';
import { knowledgeIndexConfig, type KnowledgeIndexConfig } from './config/knowledge-index.ts';
import { scheduleConfig, type ScheduleConfig } from './config/schedule.ts';
import { skillsConfig, type SkillsConfig } from './config/skills.ts';
import { dashboardConfig, type DashboardConfig } from './config/dashboard.ts';
import { packsConfig, type PacksConfig } from './config/packs.ts';
import { changesConfig, type ChangesConfig } from './config/changes.ts';
import { isolationConfig, type IsolationConfig } from './config/isolation.ts';
import { modelsConfig, type ModelsConfig } from './config/models.ts';
import { assistantConfig, type AssistantConfig } from './config/assistant.ts';
import { routingConfig, type RoutingConfig } from './config/routing.ts';
import { knowledgeConfig, type KnowledgeConfig } from './config/knowledge.ts';
import { sessionSearchConfig, type SessionSearchConfig } from './config/session-search.ts';
import { platformConfig, type PlatformConfig } from './config/platform.ts';
import { executorConfig, type ExecutorConfig } from './config/executor.ts';
import { voiceConfig, type VoiceConfig } from './config/voice.ts';
import { voiceSpeechConfig, type VoiceSpeechConfig } from './config/voice-speech.ts';
import { backgroundConfig, type BackgroundConfig } from './config/background.ts';
import { graphConfig, type GraphConfig } from './config/graph.ts';
import { workflowProjectConfig, type WorkflowProjectConfig } from './config/workflow-project.ts';
import { evaluationConfig, type EvaluationConfig } from './config/evaluation.ts';
import { improvementConfig, type ImprovementConfig } from './config/improvement.ts';
import { boardConfig, type BoardConfig } from './config/board.ts';
import { agileConfig, type AgileConfig } from './config/agile.ts';
import { tasksConfig, type TasksConfig } from './config/tasks.ts';
import { scopeApprovalConfig, type ScopeApprovalConfig } from './config/scope-approval.ts';
import { codeSandboxConfig, type CodeSandboxConfig } from './config/code-sandbox.ts';
import { workflowEngineConfig, type WorkflowEngineConfig } from './config/workflow-engine.ts';
import { workflowExpressionConfig, type WorkflowExpressionConfig } from './config/workflow-expression.ts';
import { filesConfig, type FilesConfig } from './config/files.ts';
import { workflowToolsConfig, type WorkflowToolsConfig } from './config/workflow-tools.ts';
import { workflowPermissionsConfig, type WorkflowPermissionsConfig } from './config/workflow-permissions.ts';
import { egressConfig, type EgressConfig } from './config/egress.ts';
import { approvalChannelsConfig, type ApprovalChannelsConfig } from './config/approval-channels.ts';
import { ownerChatConfig, type OwnerChatConfig } from './config/owner-chat.ts';
import { inboundHookConfig, type InboundHookConfig } from './config/inbound-hooks.ts';
import { workflowTriggersConfig, type WorkflowTriggersConfig } from './config/workflow-triggers.ts';
import { workflowActionsConfig, type WorkflowActionsConfig } from './config/workflow-actions.ts';
import { connectionsConfig, type ConnectionsConfig } from './config/connections.ts';
import { workflowDynamicConfig, type WorkflowDynamicConfig } from './config/workflow-dynamic.ts';
import { workflowDraftConfig, type WorkflowDraftConfig } from './config/workflow-draft.ts';
import { externalImportConfig, type ExternalImportConfig } from './config/external-import.ts';
import { workflowAgentConfig, type WorkflowAgentConfig } from './config/workflow-agent.ts';
import { sampleConfig, type SampleConfig } from './config/sample.ts';
import { deliveryConfig, type DeliveryConfig } from './config/delivery.ts';
import { workflowExportConfig, type WorkflowExportConfig } from './config/workflow-export.ts';
import { browserConfig, type BrowserConfig } from './config/browser.ts';
import { desktopConfig, type DesktopConfig } from './config/desktop.ts';
import keyTable from './config-keys.json' with { type: 'json' };

export type { ConfigKey } from './config/parse.ts';
export { WORD_KINDS, type WordKind } from './config/assistant.ts';
export { CODE_EMBEDDINGS, type CodeEmbedding } from './config/knowledge.ts';
export { BUNDLED_KIT_DIR } from './config/sessions.ts';
export { splitArgs, type ManagedServiceSpec, type SkippedService } from './config/services.ts';
export { dataDirOf } from './config/core.ts';

export type Config = CoreConfig &
  AgentsConfig &
  SandboxConfig &
  PersonasConfig &
  CliAgentsConfig &
  AgentEnvConfig &
  AgentEgressConfig &
  PolicyConfig &
  SessionsConfig &
  MemoryConfig &
  ProjectsConfig &
  CostConfig &
  LadderConfig &
  DocumentsConfig &
  ContextConfig &
  ArtifactsConfig &
  KnowledgeIndexConfig &
  ScheduleConfig &
  SkillsConfig &
  DashboardConfig &
  PacksConfig &
  IsolationConfig &
  ChangesConfig &
  ModelsConfig &
  AssistantConfig &
  RoutingConfig &
  KnowledgeConfig &
  SessionSearchConfig &
  PlatformConfig &
  ExecutorConfig &
  GraphConfig &
  WorkflowProjectConfig &
  WorkflowEngineConfig &
  WorkflowExpressionConfig &
  FilesConfig &
  WorkflowToolsConfig &
  WorkflowPermissionsConfig &
  InboundHookConfig &
  WorkflowTriggersConfig &
  WorkflowActionsConfig &
  ApprovalChannelsConfig &
  OwnerChatConfig &
  ConnectionsConfig &
  EgressConfig &
  WorkflowAgentConfig &
  WorkflowExportConfig &
  DeliveryConfig &
  WorkflowDynamicConfig &
  WorkflowDraftConfig &
  ExternalImportConfig &
  BackgroundConfig &
  EvaluationConfig &
  ImprovementConfig &
  BoardConfig &
  AgileConfig &
  TasksConfig &
  ScopeApprovalConfig &
  CodeSandboxConfig &
  VoiceConfig &
  VoiceSpeechConfig &
  SampleConfig &
  BrowserConfig &
  DesktopConfig;

// Set by ERZA on its built-in MCP server, so the server knows which project a session belongs to.
export const PROJECT_ID_ENV = 'ERZA_PROJECT_ID';
// Set on it only for a team lead: the lead's session id, and the sign that the delegation tools are offered.
export const TEAM_LEAD_ENV = 'ERZA_TEAM_LEAD';
// Which team tools the built-in server offers a lead: delegate, ask, or both; unset is delegate, as a chat-era lead had.
export const TEAM_TOOLS_ENV = 'ERZA_TEAM_TOOLS';
// Set on it only for a session in the personal space: the sign that the tools spanning projects are offered.
export const PERSONAL_ENV = 'ERZA_PERSONAL';
// Set on an MCP proxy: the session it serves, and the upstream server it fronts as JSON.
export const SESSION_ID_ENV = 'ERZA_SESSION_ID';
export const MCP_UPSTREAM_ENV = 'ERZA_MCP_UPSTREAM';
// The connection whose sign-in the auth relay asks ERZA for.
// Set on it by the user-level registration: no project, only the read-only tools spanning projects.
export const USER_LEVEL_ENV = 'ERZA_USER_LEVEL';

// Every ACC_* key one load reads, in the order read, with what the parsers know of it.
export function configKeys(env: NodeJS.ProcessEnv = process.env): ConfigKey[] {
  const read: string[] = [];
  const watched = new Proxy(env, { get: (target, key) => { if (typeof key === 'string' && key.startsWith('ACC_') && !read.includes(key)) read.push(key); return Reflect.get(target, key); } });
  const { noted } = recordNotes(() => loadConfig(watched));
  return read.map((name) => ({ name, ...(noted.get(name) ?? { kind: 'text', fallback: null, options: [] }) }));
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const { core, ctx } = coreConfig(env);
  return featureConfigs(env, core, ctx);
}

function featureConfigs(env: NodeJS.ProcessEnv, core: CoreConfig, ctx: ConfigContext) {
  return {
    ...core,
    ...agentsConfig(env, ctx),
    ...sandboxConfig(env),
    ...personasConfig(env, ctx),
    ...cliAgentsConfig(env),
    ...agentEnvConfig(env),
    ...agentEgressConfig(env),
    ...policyConfig(env, ctx),
    ...sessionsConfig(env, ctx),
    ...memoryConfig(env, ctx),
    ...projectsConfig(env),
    ...costConfig(env),
    ...ladderConfig(env),
    ...documentsConfig(env, ctx),
    ...contextConfig(env),
    ...artifactsConfig(env, ctx),
    ...knowledgeIndexConfig(env),
    ...scheduleConfig(env, ctx),
    ...skillsConfig(env, ctx),
    ...dashboardConfig(env),
    ...packsConfig(env, ctx),
    ...isolationConfig(env, ctx),
    ...changesConfig(env),
    ...modelsConfig(env, ctx),
    ...assistantConfig(env, ctx),
    ...routingConfig(env, ctx),
    ...knowledgeConfig(env, ctx),
    ...sessionSearchConfig(env, ctx),
    ...platformConfig(env, ctx),
    ...executorConfig(env, ctx),
    ...voiceConfig(env),
    ...voiceSpeechConfig(env, ctx),
    ...sampleConfig(env),
    ...graphConfig(env),
    ...workflowProjectConfig(env),
    ...workflowEngineConfig(env),
    ...workflowExpressionConfig(env),
    ...filesConfig(env, ctx),
    ...workflowToolsConfig(env),
    ...workflowPermissionsConfig(env),
    ...inboundHookConfig(env),
    ...workflowTriggersConfig(env),
    ...workflowActionsConfig(env),
    ...approvalChannelsConfig(env),
    ...ownerChatConfig(env),
    ...connectionsConfig(env, ctx),
    ...egressConfig(env),
    ...workflowAgentConfig(env),
    ...workflowExportConfig(env, ctx),
    ...deliveryConfig(env),
    ...workflowDynamicConfig(env),
    ...workflowDraftConfig(env),
    ...externalImportConfig(env),
    ...backgroundConfig(env),
    ...evaluationConfig(env),
    ...improvementConfig(env),
    ...boardConfig(env),
    ...agileConfig(env, workflowAgentConfig(env)),
    ...tasksConfig(env),
    ...scopeApprovalConfig(env),
    ...codeSandboxConfig(env),
    ...browserConfig(env, ctx),
    ...desktopConfig(env),
  };
}
