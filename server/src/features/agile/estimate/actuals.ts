import type { CardActual, CardEstimate } from '../../../../../contracts/estimate.ts';
import type { WorkRecord } from '../../board/index.ts';
import { staysOf } from '../charts/timeline.ts';

const MINUTE_MS = 60_000;
const minutes = (ms: number) => Math.max(0, ms) / MINUTE_MS;

// Dollars come from what the runs reported; a run that reported none is counted, never priced.
export function actualOf(rec: WorkRecord, estimate: CardEstimate | null, now: number): CardActual {
  const usd = rec.runs.reduce((n, r) => n + (r.costUsd ?? 0), 0);
  const unknownRuns = rec.runs.filter((r) => r.costUsd === null).length;
  const waiting = staysOf(rec, now);
  const spent = (status: string) => minutes(waiting.filter((s) => s.status === status).reduce((n, s) => n + s.ms, 0));
  const first = rec.runs[0];
  return {
    cardId: rec.card.id, usd, unknownRuns,
    agentMinutes: minutes(rec.runs.reduce((n, r) => n + ((r.endedAt ? Date.parse(r.endedAt) : now) - Date.parse(r.startedAt)), 0)),
    reviewWaitMinutes: spent('in_review'), blockedMinutes: spent('blocked'),
    rounds: rec.moves.filter((m) => m.from === 'in_review' && m.to !== 'done').length + 1,
    cycleMinutes: rec.card.doneAt && first ? minutes(Date.parse(rec.card.doneAt) - Date.parse(first.startedAt)) : null,
    estimate,
    accuracy: { usdRatio: estimate && estimate.usd > 0 && unknownRuns === 0 ? usd / estimate.usd : null },
  };
}
