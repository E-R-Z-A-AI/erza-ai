import type { IterationInput, IterationPatch } from '../../../../../contracts/iterations.ts';
import { HttpError } from '../../../shared/http.ts';
import type { AgileConfig } from '../../../shared/config/agile.ts';

type Limits = Pick<AgileConfig, 'agileIterationNameWords' | 'agileIterationGoalChars'>;

const text = (v: unknown, what: string): string => { if (typeof v !== 'string') throw new HttpError(`${what} must be text.`); return v.trim(); };

export function nameOf(v: unknown, cfg: Limits): string {
  const name = text(v, 'name');
  if (!name) throw new HttpError('Give the iteration a name.');
  if (name.split(/\s+/).length > cfg.agileIterationNameWords) throw new HttpError(`Keep the name to ${cfg.agileIterationNameWords} words or fewer.`);
  return name;
}

export function goalOf(v: unknown, cfg: Limits): string {
  const goal = text(v, 'goal');
  if (goal.length > cfg.agileIterationGoalChars) throw new HttpError(`Keep the goal to ${cfg.agileIterationGoalChars} characters or fewer.`);
  return goal;
}

export function dateOf(v: unknown, what: string): string {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  if (!Number.isFinite(t)) throw new HttpError(`${what} must be a date and time.`);
  return new Date(t).toISOString();
}

export function capacityOf(v: unknown): { reviews?: number; usd?: number | null } {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new HttpError('capacity must have reviews and usd.');
  const { reviews, usd } = v as Record<string, unknown>;
  if (reviews !== undefined && (!Number.isInteger(reviews) || (reviews as number) < 0)) throw new HttpError('Review capacity must be a whole number, 0 or more.');
  if (usd !== undefined && usd !== null && (typeof usd !== 'number' || !Number.isFinite(usd) || usd < 0)) throw new HttpError('Dollar capacity must be a number, 0 or more, or empty for no ceiling.');
  return { ...(reviews === undefined ? {} : { reviews: reviews as number }), ...(usd === undefined ? {} : { usd: usd as number | null }) };
}

export function cardIdsOf(v: unknown): string[] {
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw new HttpError('cardIds must be a list of card ids.');
  return [...new Set(v as string[])];
}

export const versionOf = (v: unknown): number => { if (!Number.isInteger(v)) throw new HttpError('Send the version you are changing.'); return v as number; };

export type { IterationInput, IterationPatch };
