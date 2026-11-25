export interface DocEdit { path: string; search: string; replace: string }
export type Refusal = { code: string; reason: string };

const HEADING = /^(#{1,6})\s/;

// The sections the findings point at, not the whole doc: a small model edits what it can see. Findings without a line number get the whole doc.
export function targetSections(text: string, findings: string[]): string {
  const lines = text.split(/\r?\n/);
  const named = findings.map((f) => Number(/^`[^`:]+:(\d+)`/.exec(f)?.[1])).filter((n) => n > 0 && n <= lines.length);
  if (!named.length || named.length < findings.length) return text;
  const ranges = new Map<number, number>();
  for (const n of named) {
    let start = n - 1;
    while (start > 0 && !HEADING.test(lines[start])) start--;
    const level = HEADING.exec(lines[start])?.[1].length ?? 7;
    let end = n;
    while (end < lines.length && !((HEADING.exec(lines[end])?.[1].length ?? 99) <= level)) end++;
    ranges.set(start, Math.max(ranges.get(start) ?? 0, end));
  }
  return [...ranges].sort(([a], [b]) => a - b).map(([s, e]) => lines.slice(s, e).join('\n')).join('\n\n');
}

export const envelopeSchema = (doc: string): Record<string, unknown> => ({
  type: 'object',
  properties: { edits: { type: 'array', items: { type: 'object', properties: { path: { type: 'string', enum: [doc] }, search: { type: 'string' }, replace: { type: 'string' } }, required: ['path', 'search', 'replace'], additionalProperties: false } } },
  required: ['edits'], additionalProperties: false,
});

// Strict: anything that is not exactly the envelope, or names another file, is a refusal.
export function parseEdits(raw: string, doc: string): { edits: DocEdit[] } | Refusal {
  let body: unknown;
  try { body = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { return { code: 'invalid-envelope', reason: 'the reply was not the JSON edits that were asked for' }; }
  const list = (body as { edits?: unknown } | null)?.edits;
  if (!Array.isArray(list) || !list.every((e) => e && typeof e === 'object' && ['path', 'search', 'replace'].every((k) => typeof (e as Record<string, unknown>)[k] === 'string'))) {
    return { code: 'invalid-envelope', reason: 'the reply was not a list of {path, search, replace} edits' };
  }
  const edits = list as DocEdit[];
  const other = edits.find((e) => e.path !== doc);
  return other ? { code: 'path-not-allowed', reason: `an edit names ${other.path}, but only ${doc} may be edited` } : { edits };
}

// Each search must be a verbatim, unique substring of the doc as it stands, so an edit never lands somewhere the model did not mean.
export function applyEdits(text: string, edits: DocEdit[]): { text: string } | Refusal {
  let out = text;
  for (const { search, replace } of edits) {
    if (!search) return { code: 'search-empty', reason: 'an edit has an empty search text' };
    const first = out.indexOf(search);
    if (first < 0) return { code: 'search-not-found', reason: `the search text "${search.slice(0, 60)}" is not in the doc verbatim` };
    if (out.indexOf(search, first + 1) >= 0) return { code: 'search-not-unique', reason: `the search text "${search.slice(0, 60)}" appears more than once; include more of the surrounding text` };
    out = out.slice(0, first) + replace + out.slice(first + search.length);
  }
  return { text: out };
}
