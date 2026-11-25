import { fraction, int } from './parse.ts';

export interface BackgroundConfig {
  backgroundRunReserveUsd: number;
  backgroundModelConf: number;
  backgroundDigestLimit: number;
  backgroundSummaryChars: number;
  backgroundRunWaitMs: number;
  backgroundRecentRuns: number;
  backgroundEstInputTokens: number;
  backgroundEstOutputTokens: number;
  backgroundDefaultCapUsd: number;
  backgroundLinkCandidates: number;
  backgroundLinkMax: number;
  backgroundLinkMinConf: number;
  backgroundLinkMaxConf: number;
  backgroundSessionMax: number;
  backgroundSessionChars: number;
  backgroundSessionInputChars: number;
  backgroundSessionKeepDays: number;
}

export function backgroundConfig(env: NodeJS.ProcessEnv): BackgroundConfig {
  return {
    backgroundRunReserveUsd: fraction(env, 'ACC_BACKGROUND_RUN_RESERVE_USD', 0.02),
    backgroundModelConf: fraction(env, 'ACC_BACKGROUND_MODEL_CONF', 0.6),
    backgroundDigestLimit: int(env, 'ACC_BACKGROUND_DIGEST_LIMIT', 200),
    backgroundSummaryChars: int(env, 'ACC_BACKGROUND_SUMMARY_CHARS', 400),
    backgroundRunWaitMs: int(env, 'ACC_BACKGROUND_RUN_WAIT_MS', 600_000, 100),
    backgroundRecentRuns: int(env, 'ACC_BACKGROUND_RECENT_RUNS', 10),
    backgroundEstInputTokens: int(env, 'ACC_BACKGROUND_EST_INPUT_TOKENS', 4_000),
    backgroundEstOutputTokens: int(env, 'ACC_BACKGROUND_EST_OUTPUT_TOKENS', 1_000),
    backgroundDefaultCapUsd: fraction(env, 'ACC_BACKGROUND_DEFAULT_CAP_USD', 5),
    backgroundLinkCandidates: int(env, 'ACC_BACKGROUND_LINK_CANDIDATES', 10),
    backgroundLinkMax: int(env, 'ACC_BACKGROUND_LINK_MAX', 5),
    backgroundLinkMinConf: fraction(env, 'ACC_BACKGROUND_LINK_MIN_CONF', 0.3),
    backgroundLinkMaxConf: fraction(env, 'ACC_BACKGROUND_LINK_MAX_CONF', 0.9),
    backgroundSessionMax: int(env, 'ACC_BACKGROUND_SESSION_MAX', 20),
    backgroundSessionChars: int(env, 'ACC_BACKGROUND_SESSION_CHARS', 1_500),
    backgroundSessionInputChars: int(env, 'ACC_BACKGROUND_SESSION_INPUT_CHARS', 12_000),
    backgroundSessionKeepDays: int(env, 'ACC_BACKGROUND_SESSION_KEEP_DAYS', 7),
  };
}
