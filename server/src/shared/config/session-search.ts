import path from 'node:path';
import { int, fraction, type ConfigContext } from './parse.ts';

export interface SessionSearchConfig {
  sessionSearchIndex: string;
  sessionSearchLimit: number;
  sessionSearchPerConversation: number;
  sessionSearchPool: number;
  sessionSearchQueryTerms: number;
  sessionSearchSnippetChars: number;
  sessionSearchMessageChars: number;
  sessionSearchHalfLifeDays: number;
  sessionSearchSliceMs: number;
  sessionSearchRankMax: number;
  sessionSearchBatch: number;
  sessionSearchAgentLimit: number;
  sessionSearchContext: number;
  sessionSearchWindow: number;
  sessionSearchLineChars: number;
}

export function sessionSearchConfig(env: NodeJS.ProcessEnv, { dataDir }: ConfigContext): SessionSearchConfig {
  return {
    sessionSearchIndex: env.ACC_SESSION_SEARCH_INDEX ?? path.join(dataDir, 'session-search.sqlite'),
    sessionSearchLimit: int(env, 'ACC_SESSION_SEARCH_LIMIT', 30),
    sessionSearchPerConversation: int(env, 'ACC_SESSION_SEARCH_PER_CONVERSATION', 3),
    sessionSearchPool: int(env, 'ACC_SESSION_SEARCH_POOL', 500),
    sessionSearchQueryTerms: int(env, 'ACC_SESSION_SEARCH_QUERY_TERMS', 16),
    sessionSearchSnippetChars: int(env, 'ACC_SESSION_SEARCH_SNIPPET_CHARS', 240),
    sessionSearchMessageChars: int(env, 'ACC_SESSION_SEARCH_MESSAGE_CHARS', 20_000),
    sessionSearchHalfLifeDays: fraction(env, 'ACC_SESSION_SEARCH_HALF_LIFE_DAYS', 30),
    sessionSearchSliceMs: int(env, 'ACC_SESSION_SEARCH_SLICE_MS', 40),
    sessionSearchRankMax: int(env, 'ACC_SESSION_SEARCH_RANK_MAX', 20_000),
    sessionSearchBatch: int(env, 'ACC_SESSION_SEARCH_BATCH', 50),
    sessionSearchAgentLimit: int(env, 'ACC_SESSION_SEARCH_AGENT_LIMIT', 8),
    sessionSearchContext: int(env, 'ACC_SESSION_SEARCH_CONTEXT', 1),
    sessionSearchWindow: int(env, 'ACC_SESSION_SEARCH_WINDOW', 12),
    sessionSearchLineChars: int(env, 'ACC_SESSION_SEARCH_LINE_CHARS', 1_500),
  };
}
