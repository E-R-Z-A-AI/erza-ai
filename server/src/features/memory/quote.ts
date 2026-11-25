import { foldText } from '../../shared/text.ts';

const EDGES = /^[\s"'“”«»‘’.…]+|[\s"'“”«»‘’.…]+$/g;
const flat = (text: string) => foldText(text).replace(/\s+/g, ' ').replace(EDGES, '');

// The task itself quoted back as a decision: the words open one of the person's messages and cover most of its first sentence.
export function restatesRequest(words: string | undefined, said: string[], share: number): boolean {
  const q = flat(words ?? '');
  if (!q) return false;
  return said.some((s) => {
    const m = flat(s);
    const first = m.split(/(?<=[.!?؟])\s/)[0] ?? m;
    return m.startsWith(q.slice(0, first.length)) && q.length >= share * first.length;
  });
}

// Whose words a candidate's quote is found in; null when it is in neither or too short to tie the candidate to anything.
export function quotedFrom(quote: string | undefined, person: string, reply: string, minChars: number): 'person' | 'reply' | null {
  const q = flat(quote ?? '');
  if (q.length < minChars) return null;
  return flat(person).includes(q) ? 'person' : flat(reply).includes(q) ? 'reply' : null;
}
