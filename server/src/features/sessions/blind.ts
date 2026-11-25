import type { SessionEvent } from '../../../../contracts/api.ts';

export function blindTurns(events: SessionEvent[]): number {
  let n = 0;
  for (const e of events.toReversed()) {
    if (e.kind !== 'result' || !e.ok) continue;
    if (e.context) break;
    n++;
  }
  return n;
}
