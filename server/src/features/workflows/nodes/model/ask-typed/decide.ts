import type { DecisionAnswer, DecisionQuestion } from '../../../../models/index.ts';
import { UNSURE, type TypedKind } from '../../../../../../../contracts/workflow-typed-question.ts';

export interface AskTypedConfig { state: unknown; question: string; kind: TypedKind; choices?: string[]; levels?: string[]; threshold?: number; output: string }
export interface Verdict { port: string; value: { answer: string | number; probability: number } }

export const QUESTION = 'q';

export function questionOf(c: AskTypedConfig): Record<string, DecisionQuestion> {
  if (c.kind === 'choice') return { [QUESTION]: { type: 'choice', instructions: c.question, criteria: Object.fromEntries((c.choices ?? []).map((n) => [n, n])) } };
  if (c.kind === 'score') return { [QUESTION]: { type: 'score', instructions: c.question, criteria: c.levels ?? [] } };
  return { [QUESTION]: { type: 'noul', instructions: c.question } };
}

const wrong = (c: AskTypedConfig, a: DecisionAnswer) => new Error(`The decisions model answered a ${a.type} question where a ${c.kind === 'yes_no' ? 'yes or no' : c.kind} one was asked.`);

// Below the threshold on both sides, a yes or no is unsure; a choice or a yes under it is unsure.
export function verdictOf(c: AskTypedConfig, a: DecisionAnswer, threshold: number): Verdict {
  if (c.kind === 'yes_no') {
    if (a.type !== 'noul') throw wrong(c, a);
    const yes = a.noul;
    if (yes >= threshold) return { port: 'yes', value: { answer: 'yes', probability: yes } };
    if (1 - yes >= threshold) return { port: 'no', value: { answer: 'no', probability: 1 - yes } };
    return { port: UNSURE, value: { answer: UNSURE, probability: Math.max(yes, 1 - yes) } };
  }
  if (c.kind === 'choice') {
    if (a.type !== 'choice') throw wrong(c, a);
    const probability = a.probabilities[a.choice] ?? a.confidence ?? 0;
    if ((c.choices ?? []).includes(a.choice) && probability >= threshold) return { port: a.choice, value: { answer: a.choice, probability } };
    return { port: UNSURE, value: { answer: UNSURE, probability } };
  }
  if (a.type !== 'score') throw wrong(c, a);
  return { port: 'next', value: { answer: a.score, probability: Math.max(0, ...Object.values(a.probabilities)) } };
}
