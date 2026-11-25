export function normalize(text: string): string {
  return text.toLowerCase()
    .replace(/[ً-ٟـ]/g, '')
    .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ').trim();
}

function distance<T>(a: T[], b: T[]): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}

const rate = <T>(want: T[], got: T[]): number => (want.length ? distance(want, got) / want.length : got.length ? 1 : 0);

export const wer = (want: string, got: string): number => rate(normalize(want).split(' ').filter(Boolean), normalize(got).split(' ').filter(Boolean));
export const cer = (want: string, got: string): number => rate([...normalize(want).replace(/ /g, '')], [...normalize(got).replace(/ /g, '')]);

const LATIN = /[a-z][a-z0-9-]*/g;
// Share of the English words that came back in Latin script.
export function latinKept(want: string, got: string): { kept: number; total: number } {
  const words = normalize(want).match(LATIN) ?? [];
  const heard = new Set(normalize(got).match(LATIN) ?? []);
  return { kept: words.filter((w) => heard.has(w)).length, total: words.length };
}

// Splits at script changes so each run goes to the voice that can read it.
export function runs(text: string): { lang: 'ar' | 'en'; text: string }[] {
  const out: { lang: 'ar' | 'en'; text: string }[] = [];
  for (const part of text.split(/([A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z][A-Za-z0-9-]*)*)/)) {
    if (!part.trim()) continue;
    out.push({ lang: /[A-Za-z]/.test(part) ? 'en' : 'ar', text: part.trim() });
  }
  return out;
}
