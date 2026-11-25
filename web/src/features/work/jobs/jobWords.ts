import type { EpicRollup, EpicState } from '../../../../../contracts/agile.ts';
import { splitSentence, type Split } from '../../../shared/charts/split.ts';
import { dollars } from '../estimateWords.ts';

export const JOB_STATE: Record<EpicState, string> = { empty: 'No cards yet', open: 'In progress', blocked: 'Not started', 'ready-to-close': 'Ready to close' };

export const jobStateWords = (r: EpicRollup): string => (r.status === 'done' ? 'Closed' : JOB_STATE[r.state]);

export function jobSplit(r: EpicRollup): Split {
  const { byStatus: b, total } = r.cards;
  return { approved: b.done, waiting: b.in_review, working: b.in_progress, rest: total - b.done - b.in_review - b.in_progress };
}

export const jobLine = (r: EpicRollup): string => splitSentence(jobSplit(r));

export function moneyLine(r: EpicRollup): string {
  const runs = r.spend.unknownRuns;
  const spent = runs > 0 && r.spend.usd === 0 ? 'unknown' : `${dollars(r.spend.usd)}${runs ? ` and ${runs} run${runs === 1 ? '' : 's'} reported no cost` : ''}`;
  return r.spend.estimateUsd === null ? `${spent} spent` : `${spent} of ${dollars(r.spend.estimateUsd)} estimate`;
}
