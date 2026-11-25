import type { SessionStage, TaskKind } from '../../../../contracts/api.ts';
import { WORD_KINDS, type WordKind } from '../../shared/config.ts';

const FROM_STAGE: Record<SessionStage, TaskKind> = { explore: 'question', plan: 'plan', build: 'change', review: 'review', write: 'write' };

export interface Classified { kind: TaskKind; why: string }

export const splitWords = (text: string): string[] => text.toLowerCase().split(/[^\p{L}\p{M}\p{N}']+/u).filter(Boolean);

// Words, not a model: the same request always reads the same way, and the reason names the word that decided it.
export function classifyTask(text: string, stage: SessionStage | null | undefined, words: Record<WordKind, string[]>): Classified {
  if (stage) return { kind: FROM_STAGE[stage], why: `you chose the kind of work "${stage}"` };
  const tokens = splitWords(text);
  if (!tokens.length) return { kind: 'unknown', why: 'there is no request yet' };
  if (words.question.includes(tokens[0])) return { kind: 'question', why: `it starts with "${tokens[0]}"` };
  for (const kind of WORD_KINDS) {
    if (kind === 'question') continue;
    const hit = tokens.find((t) => words[kind].includes(t));
    if (hit) return { kind, why: `it says "${hit}"` };
  }
  if (/[?؟]\s*$/.test(text)) return { kind: 'question', why: 'it ends with a question mark' };
  return { kind: 'unknown', why: 'no word in it names a kind of work' };
}
