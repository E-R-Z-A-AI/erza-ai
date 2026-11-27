import os from 'node:os';
import path from 'node:path';
import { choice, int, type ConfigContext } from './parse.ts';

export const BUNDLED_KIT_DIR = path.resolve(import.meta.dirname, '../../../../vendor/agent-harness-kit');

export interface SessionsConfig {
  sessionEventLimit: number;
  sessionSaveDelayMs: number;
  sessionDedupeMs: number;
  outputLimitChars: number;
  maxRunningSessions: number;
  projectBudgetUsdPerMonth: number;
  projectBudgetUsdPerDay: number;
  loopLimits: { repeat: number; window: number; action: 'off' | 'warn' | 'stop' };
  promptLimitChars: number;
  eventOutputChars: number;
  eventSummaryChars: number;
  probeTimeoutMs: number;
  fileLimitChars: number;
  listOutputChars: number;
  reportRefreshDebounceMs: number;
  operationHistory: number;
  streamPingMs: number;
  toolchainCacheMs: number;
  railRuntimeDays: number;
  shutdownGraceMs: number;
  cancelGraceMs: number;
  turnStartTimeoutMs: number;
  projectsHome: string;
  kitDir: string;
  kitLogCommits: number;
  kitFileLimit: number;
  harnessRecordLimit: number;
  sessionPlanDir: string;
  sessionPlanChars: number;
  askAnswerChars: number;
}

export function sessionsConfig(env: NodeJS.ProcessEnv, { dataDir }: ConfigContext): SessionsConfig {
  return {
    sessionEventLimit: int(env, 'ACC_SESSION_EVENT_LIMIT', 5_000),
    sessionSaveDelayMs: int(env, 'ACC_SESSION_SAVE_DELAY_MS', 5_000),
    sessionDedupeMs: int(env, 'ACC_SESSION_DEDUPE_MS', 300_000),
    outputLimitChars: int(env, 'ACC_OUTPUT_LIMIT_CHARS', 200_000),
    maxRunningSessions: int(env, 'ACC_MAX_RUNNING_SESSIONS', 4),
    projectBudgetUsdPerMonth: Math.max(0, Number(env.ACC_PROJECT_BUDGET_USD_PER_MONTH ?? 0) || 0),
    projectBudgetUsdPerDay: Math.max(0, Number(env.ACC_PROJECT_BUDGET_USD_PER_DAY ?? 0) || 0),
    loopLimits: { repeat: int(env, 'ACC_LOOP_REPEAT_LIMIT', 5), window: int(env, 'ACC_LOOP_WINDOW', 30), action: choice(env, 'ACC_LOOP_ACTION', ['off', 'warn', 'stop'] as const, 'warn') },
    promptLimitChars: int(env, 'ACC_PROMPT_LIMIT_CHARS', 20_000),
    eventOutputChars: int(env, 'ACC_EVENT_OUTPUT_CHARS', 4_000),
    eventSummaryChars: int(env, 'ACC_EVENT_SUMMARY_CHARS', 400),
    probeTimeoutMs: int(env, 'ACC_PROBE_TIMEOUT_MS', 20_000),
    fileLimitChars: int(env, 'ACC_FILE_LIMIT_CHARS', 200_000),
    listOutputChars: int(env, 'ACC_LIST_OUTPUT_CHARS', 4_000),
    reportRefreshDebounceMs: int(env, 'ACC_REPORT_REFRESH_DEBOUNCE_MS', 5_000, 0),
    operationHistory: int(env, 'ACC_OPERATION_HISTORY', 20),
    streamPingMs: int(env, 'ACC_STREAM_PING_MS', 15_000),
    toolchainCacheMs: int(env, 'ACC_TOOLCHAIN_CACHE_MS', 60_000),
    railRuntimeDays: int(env, 'ACC_RAIL_RUNTIME_DAYS', 30),
    shutdownGraceMs: int(env, 'ACC_SHUTDOWN_GRACE_MS', 3_000),
    cancelGraceMs: int(env, 'ACC_CANCEL_GRACE_MS', 10_000),
    turnStartTimeoutMs: int(env, 'ACC_TURN_START_TIMEOUT_MS', 300_000, 0),
    projectsHome: env.ACC_PROJECTS_HOME ?? path.join(os.homedir(), 'AgentWorkspace'),
    kitDir: env.ACC_KIT_DIR ?? BUNDLED_KIT_DIR,
    kitLogCommits: int(env, 'ACC_KIT_LOG_COMMITS', 20),
    kitFileLimit: int(env, 'ACC_KIT_FILE_LIMIT', 500),
    harnessRecordLimit: int(env, 'ACC_HARNESS_RECORD_LIMIT', 500),
    sessionPlanDir: env.ACC_SESSION_PLAN_DIR ?? path.join(dataDir, 'plans'),
    sessionPlanChars: int(env, 'ACC_SESSION_PLAN_CHARS', 200_000),
    askAnswerChars: int(env, 'ACC_ASK_ANSWER_CHARS', 2_000),
  };
}
