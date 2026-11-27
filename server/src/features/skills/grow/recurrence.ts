import type { SessionRecord } from '../../../../../contracts/api.ts';
import { jaccard, terms } from '../router.ts';
import { digestOf } from './digest.ts';

const DAY = 86_400_000;
export interface Recurrence { min: number; days: number; similarity: number }

// Sessions, this one included, whose first request is the same kind of thing, within the window.
export function timesAsked(record: SessionRecord, others: SessionRecord[], isCandidate: (r: SessionRecord) => boolean, rule: Recurrence, now = Date.now()): number {
  const mine = new Set(terms(digestOf(record).prompts[0] ?? ''));
  const same = (r: SessionRecord) => {
    const at = Date.parse(r.updatedAt || r.createdAt);
    return r.id !== record.id && isCandidate(r) && now - at <= rule.days * DAY && jaccard(mine, new Set(terms(digestOf(r).prompts[0] ?? ''))) >= rule.similarity;
  };
  return 1 + others.filter(same).length;
}
