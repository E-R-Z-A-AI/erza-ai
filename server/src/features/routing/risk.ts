import { RISK_FLAGS, type RiskFlag, type RiskFlagKind } from '../../../../contracts/api.ts';
import { splitWords } from './kinds.ts';

// Words, not a model, as with the kind of work: one flag per kind, naming the word that raised it.
export function riskFlags(text: string, words: Record<RiskFlagKind, string[]>): RiskFlag[] {
  const said = new Set(splitWords(text));
  return RISK_FLAGS.flatMap((flag) => {
    const word = words[flag].find((w) => said.has(w));
    return word ? [{ flag, word }] : [];
  });
}
