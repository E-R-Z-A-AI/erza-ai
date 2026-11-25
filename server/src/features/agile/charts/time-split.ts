import type { TimeSplit } from '../../../../../contracts/agile-charts.ts';
import { approvedIn, type Worked } from '../estimate/velocity.ts';

export function buildTimeSplit(worked: readonly Worked[], from: number, to: number): TimeSplit {
  const approved = approvedIn(worked, from, to);
  const sum = (pick: (w: Worked) => number) => approved.reduce((n, w) => n + pick(w), 0);
  return { agentMinutes: sum((w) => w.actual.agentMinutes), reviewWaitMinutes: sum((w) => w.actual.reviewWaitMinutes), blockedMinutes: sum((w) => w.actual.blockedMinutes), cards: approved.length };
}
