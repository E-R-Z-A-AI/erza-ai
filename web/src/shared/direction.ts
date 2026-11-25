const RTL_WORD = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u;
const LETTER = /\p{L}/u;

// The first strong letter decides `dir="auto"`, so "تلخيص: turn a transcript into…" would read right to left.
// Short mixed strings take the direction most of their words are written in; a tie keeps the first-letter rule.
export function scriptDir(text: string): 'rtl' | 'ltr' | 'auto' {
  let rtl = 0;
  let ltr = 0;
  for (const word of text.split(/\s+/)) {
    if (RTL_WORD.test(word)) rtl++;
    else if (LETTER.test(word)) ltr++;
  }
  return rtl > ltr ? 'rtl' : ltr > rtl ? 'ltr' : 'auto';
}
