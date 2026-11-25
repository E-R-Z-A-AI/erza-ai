import { words } from './confirm.ts';

const FILLER = new Set(['please', 'ok', 'okay', 'now', 'ممكن', 'لو', 'سمحت', 'يا', 'ايرزا', 'erza']);
const LONGEST = 4;

// A short utterance that is only a stop phrase, so "stop the server" and "خلص الشغل" still reach the assistant.
export function isStopPhrase(text: string, phrases: string[]): boolean {
  const said = words(text);
  if (!said.length || said.length > LONGEST) return false;
  const rest = said.join(' ');
  return phrases.some((p) => {
    const own = words(p).join(' ');
    return own !== '' && (rest === own || (rest.includes(own) && said.every((w) => FILLER.has(w) || own.split(' ').includes(w))));
  });
}
