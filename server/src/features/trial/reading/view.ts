import { TRIAL_READINGS, type TrialGap, type TrialMarkRow, type TrialReadings, type TrialSessionReading } from '../../../../../contracts/api.ts';
import type { Config } from '../../../shared/config.ts';
import { share, type Reading } from '../figures.ts';
import { agreementOf, agrees } from './agreement.ts';

export const READING_LABEL = { useful: 'Probably useful', mixed: 'Mixed', wasted: 'Probably wasted' } as const;

export const READING_SECTION = {
  id: 'reading', title: "ERZA's own reading",
  question: 'What the recorded facts suggest about each finished chat, without a model: how it ended, what its evidence warned, and what you did next.',
};

export const READING_GAPS: TrialGap[] = [
  { label: 'Whether writing again was a correction or the next step', reason: 'The words are kept, not what you meant by them; a quick message after a reply is counted, not judged.' },
  { label: 'Work undone or redone outside ERZA', reason: 'Only going back to a restore point here and a new conversation in the same project are seen, and only within the windows set in the configuration.' },
  { label: 'Going back to a restore point that was pruned', reason: 'An old point is no longer kept, so the chats it stood before cannot be found.' },
  { label: 'Unfinished work named in other words', reason: 'The final reply is searched for a fixed list of phrases, mostly English; other wording is missed.' },
  { label: 'Whether a cancelled chat had already done enough', reason: 'Nothing records why you stopped it.' },
];

export function readingMeasures(rows: (TrialSessionReading | null)[]): Reading[] {
  const read = rows.filter((r): r is TrialSessionReading => r !== null);
  return TRIAL_READINGS.map((r) => share(`reading-${r}`, READING_LABEL[r], read.filter((x) => x.reading === r).length, read.length, 'Of the finished chats with a reading.'));
}

// A mark teaches most where the rules are least sure: mixed readings first, then the newest.
export const teachFirst = (a: TrialMarkRow, z: TrialMarkRow): number =>
  Number(a.reading?.reading !== 'mixed') - Number(z.reading?.reading !== 'mixed') || z.endedAt.localeCompare(a.endedAt);

export function readingsOf(rows: TrialMarkRow[], config: Config): TrialReadings {
  const marked = rows.filter((r) => r.reading && r.mark);
  const agreement = agreementOf(marked.map((r) => ({ reading: r.reading!, mark: r.mark!.mark })), config.trialReadingMinMarks, config.trialReadingPoorShare);
  const disagreed = (r: TrialMarkRow) => Number(agrees(r.reading!, r.mark!.mark));
  return { agreement, checked: [...marked].sort((a, z) => disagreed(a) - disagreed(z) || z.endedAt.localeCompare(a.endedAt)).slice(0, config.trialCheckedShown) };
}
