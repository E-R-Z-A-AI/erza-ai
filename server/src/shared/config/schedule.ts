import path from 'node:path';
import { fraction, int, type ConfigContext } from './parse.ts';

export interface ScheduleConfig {
  auditFile: string;
  auditRotateBytes: number;
  auditDetailChars: number;
  auditListLimit: number;
  scheduleTickMs: number;
  scheduleCatchUpMs: number;
  scheduleSummaryChars: number;
  scheduleRunHistory: number;
  scheduleBudgetUsdPerDay: number;
  scheduleFailureLimit: number;
  scheduleConcurrency: number;
  scheduleTitleChars: number;
  scheduleMaxIntervalHours: number;
  scheduleMaxMinutes: number;
  scheduleMaxTurns: number;
  scheduleRetryMinutes: number[];
  scheduleNothingNewMarker: string;
  scheduleEventDebounceMs: number;
  scheduleEventDebounceMaxMs: number;
  headWatchMs: number;
  sessionTitleChars: number;
}

function retryMinutes(parts: string[]): number[] {
  const out = parts.map((p) => p.trim()).filter(Boolean).map(Number);
  if (out.some((n) => !Number.isInteger(n) || n <= 0)) throw new Error(`ACC_SCHEDULE_RETRY_MINUTES must be whole minutes separated by commas, got '${parts.join(',')}'`);
  return out;
}

export function scheduleConfig(env: NodeJS.ProcessEnv, { dataDir }: ConfigContext): ScheduleConfig {
  return {
    auditFile: env.ACC_AUDIT_FILE ?? path.join(dataDir, 'audit.ndjson'),
    auditRotateBytes: int(env, 'ACC_AUDIT_ROTATE_BYTES', 5_000_000),
    auditDetailChars: int(env, 'ACC_AUDIT_DETAIL_CHARS', 300),
    auditListLimit: int(env, 'ACC_AUDIT_LIST_LIMIT', 500),
    scheduleTickMs: int(env, 'ACC_SCHEDULE_TICK_MS', 30_000),
    scheduleCatchUpMs: int(env, 'ACC_SCHEDULE_CATCH_UP_MS', 7_200_000),
    scheduleSummaryChars: int(env, 'ACC_SCHEDULE_SUMMARY_CHARS', 600),
    scheduleRunHistory: int(env, 'ACC_SCHEDULE_RUN_HISTORY', 20),
    scheduleBudgetUsdPerDay: fraction(env, 'ACC_SCHEDULE_BUDGET_USD_PER_DAY', 0),
    scheduleFailureLimit: int(env, 'ACC_SCHEDULE_FAILURE_LIMIT', 5),
    scheduleConcurrency: int(env, 'ACC_SCHEDULE_CONCURRENCY', 2),
    scheduleTitleChars: int(env, 'ACC_SCHEDULE_TITLE_CHARS', 120),
    scheduleMaxIntervalHours: int(env, 'ACC_SCHEDULE_MAX_INTERVAL_HOURS', 720),
    scheduleMaxMinutes: int(env, 'ACC_SCHEDULE_MAX_MINUTES', 240),
    scheduleMaxTurns: int(env, 'ACC_SCHEDULE_MAX_TURNS', 500),
    scheduleRetryMinutes: retryMinutes((env.ACC_SCHEDULE_RETRY_MINUTES ?? '5,15,30').split(',')),
    scheduleNothingNewMarker: env.ACC_SCHEDULE_NOTHING_NEW_MARKER?.trim() || 'NOTHING NEW',
    scheduleEventDebounceMs: int(env, 'ACC_SCHEDULE_EVENT_DEBOUNCE_MS', 30_000, 0),
    scheduleEventDebounceMaxMs: int(env, 'ACC_SCHEDULE_EVENT_DEBOUNCE_MAX_MS', 3_600_000),
    headWatchMs: int(env, 'ACC_HEAD_WATCH_MS', 60_000, 0),
    sessionTitleChars: int(env, 'ACC_SESSION_TITLE_CHARS', 140),
  };
}
