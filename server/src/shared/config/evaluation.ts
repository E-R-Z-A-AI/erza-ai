import { fraction, int } from './parse.ts';

export interface EvaluationConfig {
  evalChecksPerRun: number;
  evalAskedAgainMs: number;
  evalCharsPerToken: number;
  evalRecordDays: number;
  evalEmbedUsdPerM: number;
  evalBudgetUsd: number;
  evalRunsShown: number;
}

export function evaluationConfig(env: NodeJS.ProcessEnv): EvaluationConfig {
  return {
    evalChecksPerRun: int(env, 'ACC_EVAL_CHECKS_PER_RUN', 20),
    evalAskedAgainMs: int(env, 'ACC_EVAL_ASKED_AGAIN_MS', 600_000),
    evalCharsPerToken: int(env, 'ACC_EVAL_CHARS_PER_TOKEN', 4),
    evalRecordDays: int(env, 'ACC_EVAL_RECORD_DAYS', 90),
    evalEmbedUsdPerM: fraction(env, 'ACC_EVAL_EMBED_USD_PER_M', 0.13),
    evalBudgetUsd: fraction(env, 'ACC_EVAL_BUDGET_USD', 0.1),
    evalRunsShown: int(env, 'ACC_EVAL_RUNS_SHOWN', 5),
  };
}
