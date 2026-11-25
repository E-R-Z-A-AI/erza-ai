import type { TrialReading, TrialReadingFact } from '../../../../../contracts/api.ts';

export interface ReadingRule { fact: TrialReadingFact; reading: TrialReading }

// The first rule whose fact is present decides; nothing summed, nothing weighed. No rule matched reads as useful.
export function decide(present: Set<TrialReadingFact>, rules: ReadingRule[]): { reading: TrialReading; decidedBy: TrialReadingFact | null } {
  const rule = rules.find((r) => present.has(r.fact));
  return rule ? { reading: rule.reading, decidedBy: rule.fact } : { reading: 'useful', decidedBy: null };
}
