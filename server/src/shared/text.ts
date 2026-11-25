const MARKS = /[̀-ًͯ-ٰٟۖ-ۭـ]/g;
const EASTERN_DIGITS = /[٠-٩۰-۹]/g;

// One folding for indexed text and for queries, so the two always agree: case, accents and Arabic spelling
// variants (hamza seats, alef wasla, alef maqsura, taa marbuta, tashkeel, tatweel, presentation forms, digits).
export function foldText(text: string): string {
  return text.normalize('NFKD')
    .replace(MARKS, '')
    .replace(/[آأإٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(EASTERN_DIGITS, (d) => String(d.charCodeAt(0) & 0xF))
    .toLowerCase();
}

// A request that only runs a command or skill by name, such as "/review src": a path like "/e/repos" is not one.
export const isSlashCommand = (text: string): boolean => /^\s*\/[\w:-]+(\s|$)/.test(text);

export function foldedTerms(text: string): string[] {
  return foldText(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

// A model id as runtimes and providers spell them; the one check for profiles and sessions.
export const MODEL_ID = /^[\w.:/@[\]-]+$/;
export const MODEL_ID_HINT = 'model must be a model id: letters, digits and . : / @ [ ] _ - only.';

// English plurals for the words the app counts: entry → entries, address → addresses, file → files.
const many = (word: string): string => (/[^aeiou]y$/.test(word) ? `${word.slice(0, -1)}ies` : /(s|x|z|ch|sh)$/.test(word) ? `${word}es` : `${word}s`);
export const plural = (n: number, word: string): string => `${n} ${n === 1 ? word : many(word)}`;

// One line cut to `max` characters, the last one an ellipsis.
export const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text);

// A lowercase ASCII name for branches, folders and ids: runs of anything else become one dash.
export const slug = (text: string, limit: number): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, limit).replace(/-+$/, '');
