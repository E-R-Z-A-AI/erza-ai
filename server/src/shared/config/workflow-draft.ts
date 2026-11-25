import { int } from './parse.ts';

export interface WorkflowDraftConfig {
  workflowDraftAttempts: number;
  workflowDraftPromptChars: number;
  workflowDraftMaxTokens: number;
  workflowDraftTimeoutMs: number;
  workflowDraftSchemaDepth: number;
  workflowKnowledgeListLimit: number;
}

export function workflowDraftConfig(env: NodeJS.ProcessEnv): WorkflowDraftConfig {
  return {
    workflowDraftAttempts: int(env, 'ACC_WORKFLOW_DRAFT_ATTEMPTS', 3),
    workflowDraftPromptChars: int(env, 'ACC_WORKFLOW_DRAFT_PROMPT_CHARS', 4_000),
    workflowDraftMaxTokens: int(env, 'ACC_WORKFLOW_DRAFT_MAX_TOKENS', 6_000),
    workflowDraftTimeoutMs: int(env, 'ACC_WORKFLOW_DRAFT_TIMEOUT_MS', 120_000, 100),
    workflowDraftSchemaDepth: int(env, 'ACC_WORKFLOW_DRAFT_SCHEMA_DEPTH', 3, 1),
    workflowKnowledgeListLimit: int(env, 'ACC_WORKFLOW_KNOWLEDGE_LIST_LIMIT', 500),
  };
}
