import type { RunCeiling, ScheduleCeiling } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';

// A schedule's own "stop after": whole numbers, lowered to the configured maximum; null or nothing leaves the configured one.
export function cleanCeiling(value: unknown, config: Config): ScheduleCeiling | undefined {
  if (value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) throw new HttpError('ceiling must give minutes, turns or both.');
  const out: ScheduleCeiling = {};
  for (const [key, max] of [['minutes', config.scheduleMaxMinutes], ['turns', config.scheduleMaxTurns]] as const) {
    const n = (value as Record<string, unknown>)[key];
    if (n === undefined || n === null) continue;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) throw new HttpError(`ceiling.${key} must be a whole number of 1 or more.`);
    out[key] = Math.min(n, max);
  }
  return Object.keys(out).length ? out : undefined;
}

// Clamped again here: the maximum may have been lowered since the schedule was saved.
export const runCeiling = (own: ScheduleCeiling | undefined, config: Config): RunCeiling => ({
  ...config.unattendedCeiling,
  ...(own?.minutes ? { minutes: Math.min(own.minutes, config.scheduleMaxMinutes) } : {}),
  ...(own?.turns ? { turns: Math.min(own.turns, config.scheduleMaxTurns) } : {}),
});
