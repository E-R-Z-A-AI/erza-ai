import path from 'node:path';
import { choice, note, flag, int, list } from './parse.ts';

export interface ContextConfig {
  mcpRegistryUrl: string;
  mcpTestTimeoutMs: number;
  mcpSecretsNoVault: 'ask' | 'refuse' | 'plain';
  mcpDiscoveryCacheMs: number;
  mcpSignInMs: number;
  mcpTokenRefreshMs: number;
  mcpCodexDiscovery: boolean;
  contextItemLimit: number;
  contextToolHint: string;
  contextToolHintGeneral: string;
  contextGeneralNote: string;
  contextCodeWinsNote: string;
  contextReplyLanguageNote: string;
  personalFolder: string;
  personalProjectLines: number;
  personalLineChars: number;
  personalRouterRules: string;
  personalStatusLimit: number;
  personalAnswerTimeoutMs: number;
  personalAnswerMaxTokens: number;
  personalQuestionChars: number;
  personalContextChars: number;
  personalItemsShown: number;
  personalRecentLimit: number;
  personalRecentDays: number;
  personalHandoffLimit: number;
  personalToolsAllowed: string[];
  gitCacheMs: number;
  gitMaxAgeMs: number;
  mcpToolLimit: number;
  mcpCatalogLimit: number;
  mcpClientName: string;
  mcpProxy: boolean;
  mcpProxyServer: string;
  mcpSignInClientName: string;
  mcpProxyArgLimit: number;
  mcpProxyResultChars: number;
  mcpProxyTimeoutMs: number;
  mcpToolCallTimeoutMs: number;
  mcpToolResultChars: number;
}

export function contextConfig(env: NodeJS.ProcessEnv): ContextConfig {
  return {
    mcpRegistryUrl: env.ACC_MCP_REGISTRY_URL ?? 'https://registry.modelcontextprotocol.io',
    mcpTestTimeoutMs: int(env, 'ACC_MCP_TEST_TIMEOUT_MS', 30_000),
    mcpSecretsNoVault: choice(env, 'ACC_MCP_SECRETS_NO_VAULT', ['ask', 'refuse', 'plain'] as const, 'ask'),
    mcpDiscoveryCacheMs: int(env, 'ACC_MCP_DISCOVERY_CACHE_MS', 30_000),
    mcpSignInMs: int(env, 'ACC_MCP_SIGN_IN_MS', 600_000),
    mcpTokenRefreshMs: int(env, 'ACC_MCP_TOKEN_REFRESH_MS', 120_000),
    mcpCodexDiscovery: flag(env, 'ACC_MCP_CODEX_DISCOVERY', true),
    contextItemLimit: int(env, 'ACC_CONTEXT_ITEM_LIMIT', 20),
    contextToolHint: env.ACC_CONTEXT_TOOL_HINT ?? 'knowledge_search: Prefer the erza-tools knowledge_search over grepping widely.|file_outline: Use file_outline to see the symbols of a large file before reading it whole.',
    contextToolHintGeneral: env.ACC_CONTEXT_TOOL_HINT_GENERAL ?? 'knowledge_search: Search the project documents with the erza-tools knowledge_search before reading many files.',
    contextGeneralNote: env.ACC_CONTEXT_GENERAL_NOTE ?? [
      'This project is not software. It is the person\'s own work on a subject: planning, research, writing, learning, marketing, or whatever the description below says.',
      'Its folder holds the project\'s documents; an empty folder only means nothing has been written yet.',
      'Help in those terms: answer from this context and the documents, and write plain documents when something should be kept.',
      'Do not bring up git, repositories, code, scripts or developer tooling, and do not apply coding rules from your other instructions, unless the person asks for code.',
    ].join(' '),
    contextCodeWinsNote: env.ACC_CONTEXT_CODE_WINS_NOTE ?? 'Files win over these notes; name any stale note.',
    contextReplyLanguageNote: env.ACC_CONTEXT_REPLY_LANGUAGE_NOTE ?? "Reply in the language of the person's request. A remembered preference about language applies only to the kind of output it names, such as reports, never to every reply.",
    personalFolder: env.ACC_PERSONAL_FOLDER || 'Personal',
    personalProjectLines: int(env, 'ACC_PERSONAL_PROJECT_LINES', 30),
    personalLineChars: int(env, 'ACC_PERSONAL_LINE_CHARS', 100),
    personalRouterRules: env.ACC_PERSONAL_ROUTER_RULES || path.resolve(import.meta.dirname, '../../features/personal/router-rules.json'),
    personalStatusLimit: int(env, 'ACC_PERSONAL_STATUS_LIMIT', 8),
    personalAnswerTimeoutMs: int(env, 'ACC_PERSONAL_ANSWER_TIMEOUT_MS', 30_000),
    personalAnswerMaxTokens: int(env, 'ACC_PERSONAL_ANSWER_MAX_TOKENS', 600),
    personalQuestionChars: int(env, 'ACC_PERSONAL_QUESTION_CHARS', 2_000),
    personalContextChars: int(env, 'ACC_PERSONAL_CONTEXT_CHARS', 3_000),
    personalItemsShown: int(env, 'ACC_PERSONAL_ITEMS_SHOWN', 10),
    personalRecentLimit: int(env, 'ACC_PERSONAL_RECENT_LIMIT', 30),
    personalRecentDays: int(env, 'ACC_PERSONAL_RECENT_DAYS', 7),
    personalHandoffLimit: int(env, 'ACC_PERSONAL_HANDOFF_LIMIT', 20),
    personalToolsAllowed: list(env.ACC_PERSONAL_TOOLS_ALLOWED ?? 'list_projects,recent_conversations,project_knowledge_search,search_everything,hand_to_project'),
    gitCacheMs: int(env, 'ACC_GIT_CACHE_MS', 2_000),
    gitMaxAgeMs: int(env, 'ACC_GIT_MAX_AGE_MS', 300_000),
    mcpToolLimit: int(env, 'ACC_MCP_TOOL_LIMIT', 200),
    mcpCatalogLimit: int(env, 'ACC_MCP_CATALOG_LIMIT', 5_000),
    mcpClientName: env.ACC_MCP_CLIENT_NAME ?? 'agent-command-center',
    mcpProxy: flag(env, 'ACC_MCP_PROXY', false),
    mcpProxyServer: env.ACC_MCP_PROXY_SERVER ?? path.resolve(import.meta.dirname, '../../../../mcp-server/mcp-proxy.ts'),
    mcpSignInClientName: env.ACC_MCP_SIGN_IN_CLIENT_NAME ?? 'ERZA',
    mcpProxyArgLimit: int(env, 'ACC_MCP_PROXY_ARG_LIMIT', 200),
    mcpProxyResultChars: int(env, 'ACC_MCP_PROXY_RESULT_CHARS', 2_000),
    mcpProxyTimeoutMs: int(env, 'ACC_MCP_PROXY_TIMEOUT_MS', 10_000),
    mcpToolCallTimeoutMs: int(env, 'ACC_MCP_TOOL_CALL_TIMEOUT_MS', 60_000),
    mcpToolResultChars: int(env, 'ACC_MCP_TOOL_RESULT_CHARS', 20_000),
  };
}
