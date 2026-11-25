import { headingSlug } from '../../shared/slug.ts';

export interface OutlineEntry { title: string; anchor: string; level: 2 | 3 }

// The page's second- and third-level headings, with the same anchors the Markdown component gives them.
export function outlineOf(body: string): OutlineEntry[] {
  const out: OutlineEntry[] = [];
  const seen = new Map<string, number>();
  let fenced = false;
  for (const line of body.replace(/\r\n/g, '\n').split('\n')) {
    if (line.startsWith('```')) { fenced = !fenced; continue; }
    const h = fenced ? null : /^(#{1,4})\s+(.*)$/.exec(line);
    if (!h) continue;
    const base = headingSlug(h[2]);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    if (h[1].length === 2 || h[1].length === 3) out.push({ title: h[2].replace(/[`*]/g, ''), anchor: n ? `${base}-${n}` : base, level: h[1].length as 2 | 3 });
  }
  return out;
}
