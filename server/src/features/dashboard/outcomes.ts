import { SESSION_ENDINGS, type DashboardActivity, type SessionEnding } from '../../../../contracts/api.ts';
import { bucketOf, type Buckets } from './buckets.ts';
import type { SessionDigest } from './digest.ts';
import { spread } from './spread.ts';

const isEnding = (s: string): s is SessionEnding => (SESSION_ENDINGS as readonly string[]).includes(s);
export const workOf = (d: SessionDigest): number => d.turns.reduce((n, t) => n + t.workMs, 0);

// How sessions that ended in the range ended, how long their turns ran, and what their evidence warned about.
// "Changed and not checked" is a software check, so only sessions in software projects are counted for it.
export function outcomesSection(digests: SessionDigest[], b: Buckets, software: Set<string>): Omit<DashboardActivity['sessions'], 'from'> {
  const n = b.starts.length;
  const ended = Object.fromEntries(SESSION_ENDINGS.map((s) => [s, Array<number>(n).fill(0)])) as Record<SessionEnding, number[]>;
  const work: number[] = [];
  const evidence = { finished: 0, warned: 0, failedCommand: 0, checked: 0, unchecked: 0 };
  for (const d of digests) {
    if (d.endedAt === null || !isEnding(d.status)) continue;
    const i = bucketOf(b, d.endedAt);
    if (i < 0) continue;
    ended[d.status][i]++;
    work.push(workOf(d));
    evidence.finished++;
    const counted = software.has(d.projectId);
    if (counted) evidence.checked++;
    if (d.commands !== 'pass') evidence.failedCommand++;
    if (counted && d.unchecked) evidence.unchecked++;
    if (d.commands !== 'pass' || (counted && d.unchecked)) evidence.warned++;
  }
  return { ended, work: spread(work), evidence };
}
