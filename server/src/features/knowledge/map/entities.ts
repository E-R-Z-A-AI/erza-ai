// Heuristic entities, found without a model: Latin capitalised names, emails, @handles, #tags, dates and amounts.
// Arabic names are left out on purpose: without a model, Arabic has no capital letters to lean on.
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const HANDLE = /(?<![\w@.])@[A-Za-z][\w]{1,29}\b/g;
const TAG = /(?<![\w#&/])#[A-Za-z][\w-]{1,40}/g;
const HEX = /^#[0-9a-f]{3,8}$/i;
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/g;
const MONTHS = 'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';
const WORD_DATE = new RegExp(`\\b(?:\\d{1,2} (?:${MONTHS}) \\d{4}|(?:${MONTHS}) \\d{1,2}, \\d{4})\\b`, 'g');
const MONEY = /(?:[$€£]\s?\d[\d,]*(?:\.\d+)?|\b\d[\d,]*(?:\.\d+)?\s?(?:USD|EUR|GBP|JOD|AED|SAR)\b)/g;
const NAME = /\b[A-Z][a-z]+(?: [A-Z][a-z]+){1,3}\b/g;
const LEADING = new Set(['The', 'A', 'An', 'This', 'That', 'These', 'Those', 'In', 'On', 'At', 'For', 'From', 'To', 'And', 'But', 'Or', 'If', 'When', 'We', 'I', 'It', 'Our', 'My', 'Your', 'See', 'Read', 'Use', 'Run', 'Then', 'With']);

// key (kind and normalised form) -> the label first seen
export function entities(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const add = (kind: string, label: string, norm = label.toLowerCase()) => { if (!out.has(`${kind}:${norm}`)) out.set(`${kind}:${norm}`, label); };
  for (const [m] of text.matchAll(EMAIL)) add('email', m);
  for (const [m] of text.matchAll(HANDLE)) add('handle', m);
  for (const [m] of text.matchAll(TAG)) if (!HEX.test(m)) add('tag', m);
  for (const [m] of text.matchAll(ISO_DATE)) add('date', m);
  for (const [m] of text.matchAll(WORD_DATE)) add('date', m);
  for (const [m] of text.matchAll(MONEY)) add('money', m, m.replace(/[\s,]/g, '').toLowerCase());
  for (const [m] of text.matchAll(NAME)) {
    const words = m.split(' ');
    while (words.length && LEADING.has(words[0])) words.shift();
    if (words.length >= 2) add('name', words.join(' '));
  }
  return out;
}
