import path from 'node:path';
import { flag, int, fraction } from './parse.ts';

export interface CostConfig {
  costCli: string;
  costDays: number;
  costCacheMs: number;
  costTimeoutMs: number;
  costOffline: boolean;
  liveCostCacheReadShare: number;
  liveCostStepUsd: number;
  kitNumbersDays: number;
  kitNumbersCacheMs: number;
  driftDays: number;
  kitDraftLimit: number;
  kitDraftDocChars: number;
  kitDraftLogChars: number;
  kitDraftMaxTokens: number;
  kitDraftMaxRewriteShare: number;
  weeklyReportDays: number;
  weeklyReportMaxTokens: number;
  weeklyReportKeep: number;
  weeklyReportPrompt: string;
  kitDraftPrompt: string;
  kitDraftEditPrompt: string;
}

export function costConfig(env: NodeJS.ProcessEnv): CostConfig {
  return {
    costCli: env.ACC_COST_CLI ?? path.resolve(import.meta.dirname, '../../../../node_modules/ccusage/src/cli.js'),
    costDays: int(env, 'ACC_COST_DAYS', 14),
    costCacheMs: int(env, 'ACC_COST_CACHE_MS', 600_000),
    costTimeoutMs: int(env, 'ACC_COST_TIMEOUT_MS', 180_000),
    costOffline: flag(env, 'ACC_COST_OFFLINE', false),
    liveCostCacheReadShare: fraction(env, 'ACC_LIVE_COST_CACHE_READ_SHARE', 0.1),
    liveCostStepUsd: fraction(env, 'ACC_LIVE_COST_STEP_USD', 0.02),
    kitNumbersDays: int(env, 'ACC_KIT_NUMBERS_DAYS', 7),
    kitNumbersCacheMs: int(env, 'ACC_KIT_NUMBERS_CACHE_MS', 600_000),
    driftDays: int(env, 'ACC_DRIFT_DAYS', 7),
    kitDraftLimit: int(env, 'ACC_KIT_DRAFT_LIMIT', 50),
    kitDraftDocChars: int(env, 'ACC_KIT_DRAFT_DOC_CHARS', 40_000),
    kitDraftLogChars: int(env, 'ACC_KIT_DRAFT_LOG_CHARS', 12_000),
    kitDraftMaxTokens: int(env, 'ACC_KIT_DRAFT_MAX_TOKENS', 8_000),
    kitDraftMaxRewriteShare: fraction(env, 'ACC_KIT_DRAFT_MAX_REWRITE_SHARE', 0.3),
    weeklyReportDays: int(env, 'ACC_WEEKLY_REPORT_DAYS', 7),
    weeklyReportMaxTokens: int(env, 'ACC_WEEKLY_REPORT_MAX_TOKENS', 1_500),
    weeklyReportKeep: int(env, 'ACC_WEEKLY_REPORT_KEEP', 26),
    weeklyReportPrompt: env.ACC_WEEKLY_REPORT_PROMPT ?? 'Write a weekly report of one software project for its owner, from the JSON facts given and nothing else. Facts only: no advice, no guesses, no praise, no blame. Short plain sentences and short lists. Give each number as the facts state it, and say "not recorded" where a fact is null. Compare with the baseline only where both numbers are given. End with no summary.',
    kitDraftPrompt: env.ACC_KIT_DRAFT_PROMPT ?? 'You update one documentation file of a software repository so that it matches the code again. You are given the file, the findings that say where it may no longer match, and the recent commit history of the code. Change only what the findings and the history show to be out of date; keep every other line, the headings, the order and the style exactly as they are. Never invent facts the history does not show; where you cannot tell what the right text is, leave the line as it is. Reply with the whole updated file and nothing else, no code fences.',
    kitDraftEditPrompt: env.ACC_KIT_DRAFT_EDIT_PROMPT ?? 'You fix one documentation file of a software repository. You are given findings that say where it may no longer match the code, the recent commit history, and the part of the file to change. Reply with JSON only: {"edits": [{"path": the file name, "search": text copied exactly from the part given, "replace": the new text}]}. Each search must appear exactly once in the file, so copy enough surrounding words to be unique. Change only what the findings and the history show to be out of date; never invent facts the history does not show. If nothing needs to change, reply {"edits": []}.',
  };
}
