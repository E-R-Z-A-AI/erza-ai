import { ERZA_EFFORTS, type EffortProfile, type ErzaEffort } from '../../../contracts/api.ts';

const MINUTE_MS = 60_000;

export const DEFAULT_EFFORT_PROFILES: EffortProfile[] = [
  { id: 'light', purpose: 'Questions, summaries and small lookups.', effort: 'light', maxTurns: 15, budgetUsd: 0.5, wallClockMs: 10 * MINUTE_MS },
  { id: 'standard', purpose: 'Everyday changes and plans.', effort: 'standard', maxTurns: 40, budgetUsd: 3, wallClockMs: 30 * MINUTE_MS },
  { id: 'deep', purpose: 'Risky changes and reviews that need the most care.', effort: 'deep', maxTurns: 80, budgetUsd: 10, wallClockMs: 60 * MINUTE_MS },
  { id: 'planner', purpose: 'Planning before any change is made.', effort: 'standard', maxTurns: 20, budgetUsd: 2, wallClockMs: 15 * MINUTE_MS },
];

const cap = (name: string, id: string, v: unknown, whole: boolean): number | null => {
  if (v === null) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || (whole && !Number.isInteger(v))) throw new Error(`${name}: profile '${id}' needs ${name.split('.')[1]} to be a positive ${whole ? 'whole ' : ''}number or null`);
  return v;
};

// A listed profile replaces the default with the same id field by field; a new id needs at least its effort.
export function parseEffortProfiles(raw: string | undefined, name: string): EffortProfile[] {
  if (!raw?.trim()) return DEFAULT_EFFORT_PROFILES;
  let given: unknown;
  try { given = JSON.parse(raw); } catch (e) { throw new Error(`${name} must be JSON: ${(e as Error).message}`); }
  if (!Array.isArray(given)) throw new Error(`${name} must be a JSON list of profiles`);
  const byId = new Map(DEFAULT_EFFORT_PROFILES.map((p) => [p.id, p]));
  for (const item of given as Record<string, unknown>[]) {
    const id = typeof item?.id === 'string' ? item.id.trim() : '';
    if (!id) throw new Error(`${name}: every profile needs an id`);
    const base = byId.get(id);
    const effort = item.effort ?? base?.effort;
    if (!ERZA_EFFORTS.includes(effort as ErzaEffort)) throw new Error(`${name}: profile '${id}' needs effort ${ERZA_EFFORTS.join(', ')}`);
    byId.set(id, {
      id, purpose: typeof item.purpose === 'string' ? item.purpose : base?.purpose ?? '', effort: effort as ErzaEffort,
      maxTurns: item.maxTurns === undefined ? base?.maxTurns ?? null : cap(`${name}.maxTurns`, id, item.maxTurns, true),
      budgetUsd: item.budgetUsd === undefined ? base?.budgetUsd ?? null : cap(`${name}.budgetUsd`, id, item.budgetUsd, false),
      wallClockMs: item.wallClockMs === undefined ? base?.wallClockMs ?? null : cap(`${name}.wallClockMs`, id, item.wallClockMs, true),
    });
  }
  return [...byId.values()];
}
