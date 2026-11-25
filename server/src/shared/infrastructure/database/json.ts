import { HttpError } from '../../http.ts';

const BAD = /\u0000|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
export const cleanText = (s: string) => (BAD.test(s) ? s.replace(new RegExp(BAD, 'g'), '\ufffd') : s);

// JSON a jsonb column accepts: Postgres refuses a NUL character and a lone surrogate, which a person's text can hold.
export function jsonText(value: unknown): string {
  try { return stringify(value); } catch (e) { throw e instanceof RangeError ? new HttpError('A value is nested too deeply to be stored.', 400) : e; }
}

function stringify(value: unknown): string {
  return JSON.stringify(value ?? null, (_k, v) => {
    if (typeof v === 'string') return cleanText(v);
    if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).some((k) => BAD.test(k))) return Object.fromEntries(Object.entries(v).map(([k, x]) => [cleanText(k), x]));
    return v;
  });
}
