const DIACRITICS = /[\u064B-\u065F\u0670\u0640]/g;
const ALEF = /[\u0622\u0623\u0625\u0671]/g;
const WORD = /[^\p{L}\p{N}]+/u;

export function normalise(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(DIACRITICS, '').replace(ALEF, '\u0627').replace(/\u0649/g, '\u064A');
}

// One tokeniser for the pack builder and the runner, so what is indexed and what is asked cannot drift apart.
export function tokenize(text: string, ngram: number): string[] {
  const out: string[] = [];
  for (const word of normalise(text).split(WORD)) {
    if (!word) continue;
    if (word.length <= ngram) { out.push(word); continue; }
    for (let i = 0; i + ngram <= word.length; i++) out.push(word.slice(i, i + ngram));
  }
  return out;
}
