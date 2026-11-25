import { MODEL_ADAPTERS, type ModelAdapter, type ModelSettings, LADDER_RUNGS, type LadderKind, type LadderRung } from '../../../../contracts/api.ts';
import { flag, int, fraction, list } from './parse.ts';

export interface LadderConfig {
  ladderRungs: Record<LadderKind, LadderRung[]>;
  ladderRefusalsBeforeUp: number;
  ladderEngineRetries: number;
  ladderRetryDelayMs: number;
  ladderEnvelope: boolean;
  ladderCliRuntime: string;
  ladderCliTimeoutMs: number;
  ladderApi: Pick<ModelSettings, 'adapter' | 'url' | 'model' | 'keyEnv'>;
  ladderApiDailyUsd: number;
  ladderApiUsdPerAttempt: number;
  costOutputChars: number;
  usageCounterKeepDays: number;
  usageUnusedDays: number;
}


function rungs(env: NodeJS.ProcessEnv, name: string): LadderRung[] {
  const values = list(env[name] ?? 'local,api');
  const unknown = values.filter((v) => !(LADDER_RUNGS as readonly string[]).includes(v));
  if (unknown.length) throw new Error(`${name} must list rungs from ${LADDER_RUNGS.join(', ')}, got '${unknown.join(', ')}'`);
  return [...new Set(values)] as LadderRung[];
}

function ladderApi(env: NodeJS.ProcessEnv): LadderConfig['ladderApi'] {
  const adapter = env.ACC_LADDER_API_ADAPTER || null;
  if (adapter !== null && !(MODEL_ADAPTERS as readonly string[]).includes(adapter)) throw new Error(`ACC_LADDER_API_ADAPTER must be one of ${MODEL_ADAPTERS.join(', ')}, got '${adapter}'`);
  return { adapter: adapter as ModelAdapter | null, url: env.ACC_LADDER_API_URL ?? '', model: env.ACC_LADDER_API_MODEL ?? '', keyEnv: env.ACC_LADDER_API_KEY_ENV ?? '' };
}

export function ladderConfig(env: NodeJS.ProcessEnv): LadderConfig {
  return {
    ladderRungs: { 'doc-draft': rungs(env, 'ACC_LADDER_DOC_DRAFT') },
    ladderRefusalsBeforeUp: int(env, 'ACC_LADDER_REFUSALS_BEFORE_UP', 2),
    ladderEngineRetries: int(env, 'ACC_LADDER_ENGINE_RETRIES', 1, 0),
    ladderRetryDelayMs: int(env, 'ACC_LADDER_RETRY_DELAY_MS', 2_000, 0),
    ladderEnvelope: flag(env, 'ACC_LADDER_ENVELOPE', true),
    ladderCliRuntime: env.ACC_LADDER_CLI_RUNTIME || 'claude',
    ladderCliTimeoutMs: int(env, 'ACC_LADDER_CLI_TIMEOUT_MS', 300_000),
    ladderApi: ladderApi(env),
    ladderApiDailyUsd: fraction(env, 'ACC_LADDER_API_DAILY_USD', 1),
    ladderApiUsdPerAttempt: fraction(env, 'ACC_LADDER_API_USD_PER_ATTEMPT', 0.05),
    costOutputChars: int(env, 'ACC_COST_OUTPUT_CHARS', 20_000_000),
    usageCounterKeepDays: int(env, 'ACC_USAGE_COUNTER_KEEP_DAYS', 120),
    usageUnusedDays: int(env, 'ACC_USAGE_UNUSED_DAYS', 14),
  };
}
