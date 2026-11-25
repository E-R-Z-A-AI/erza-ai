import { TRIAL_READINGS, type TrialAgreement, type TrialMark, type TrialReading, type TrialSessionReading } from '../../../../../contracts/api.ts';

export const MARK_OF: Record<TrialReading, TrialMark> = { useful: 'useful', mixed: 'partly', wasted: 'wasted' };

export const agrees = (reading: TrialSessionReading, mark: TrialMark): boolean => MARK_OF[reading.reading] === mark;

// Every session that has both a mark and a reading; the mark is the person's, so it is the side checked against.
export function agreementOf(pairs: { reading: TrialSessionReading; mark: TrialMark }[], minMarks: number, poorShare: number): TrialAgreement {
  const byReading = Object.fromEntries(TRIAL_READINGS.map((r) => [r, { marked: 0, agreed: 0 }])) as TrialAgreement['byReading'];
  let agreed = 0;
  for (const p of pairs) {
    const hit = agrees(p.reading, p.mark);
    byReading[p.reading.reading].marked++;
    if (hit) { byReading[p.reading.reading].agreed++; agreed++; }
  }
  const enough = pairs.length >= minMarks;
  return { marked: pairs.length, agreed, minMarks, enough, poor: enough && agreed < poorShare * pairs.length, byReading };
}
