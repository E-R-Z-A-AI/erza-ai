import type { QueueHistory } from '../../../../../contracts/agile-charts.ts';
import type { WorkRecord } from '../../board/index.ts';

const HOUR_MS = 3_600_000;
const MERGE_STEPS = 12;

export function buildQueueHistory(records: readonly WorkRecord[], from: number, to: number, limit: number, maxPoints: number): QueueHistory {
  const events = records.flatMap((r) => r.moves.flatMap((m) => (m.to === 'in_review' ? [{ at: Date.parse(m.at), by: 1 }] : m.from === 'in_review' ? [{ at: Date.parse(m.at), by: -1 }] : [])))
    .sort((a, b) => a.at - b.at);
  let waiting = 0;
  let start = 0;
  let points: { at: number; waiting: number }[] = [];
  for (const e of events) {
    if (e.at > to) break;
    waiting = Math.max(0, waiting + e.by);
    if (e.at < from) start = waiting; else points.push({ at: e.at, waiting });
  }
  points = [{ at: from, waiting: start }, ...points, { at: to, waiting }];
  for (let unit = HOUR_MS, n = 0; points.length > maxPoints && n < MERGE_STEPS; unit *= 2, n++) {
    const kept = new Map<number, { at: number; waiting: number }>();
    for (const p of points) kept.set(Math.floor(p.at / unit), p);
    points = [...kept.values()];
  }
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString(), limit, points: points.map((p) => ({ at: new Date(p.at).toISOString(), waiting: p.waiting })) };
}
