import type { GuidePage } from '../../../../contracts/api.ts';
import { headingSlug } from '../../shared/slug.ts';

export interface GuideHit { page: GuidePage; heading: string; anchor: string | null; snippet: string }

const plain = (line: string) => line.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '').replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();

// Every word of the query must appear in one section (a heading and the text under it).
export function searchGuide(query: string, pages: GuidePage[], texts: Record<string, string>, limit: number): GuideHit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits: (GuideHit & { score: number })[] = [];
  for (const page of pages) {
    const text = texts[page.slug];
    if (!text) continue;
    const seen = new Map<string, number>();
    let section = { heading: page.title, anchor: null as string | null, lines: [] as string[] };
    const flush = () => {
      const body = section.lines.map(plain).filter(Boolean);
      const haystack = `${section.heading} ${body.join(' ')}`.toLowerCase();
      if (!words.every((w) => haystack.includes(w))) return;
      const line = body.find((l) => words.some((w) => l.toLowerCase().includes(w))) ?? body[0] ?? '';
      const at = Math.max(0, line.toLowerCase().indexOf(words[0]) - 60);
      const score = words.filter((w) => section.heading.toLowerCase().includes(w)).length * 2 + (page.title.toLowerCase().includes(words[0]) ? 1 : 0);
      hits.push({ page, heading: section.heading, anchor: section.anchor, snippet: (at ? '…' : '') + line.slice(at, at + 160), score });
    };
    let fenced = false;
    for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
      if (line.startsWith('```')) fenced = !fenced;
      const h = fenced ? null : /^(#{1,4})\s+(.*)$/.exec(line);
      if (!h) { section.lines.push(line); continue; }
      flush();
      const base = headingSlug(h[2]);
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      section = { heading: plain(h[2]), anchor: h[1].length === 1 ? null : n ? `${base}-${n}` : base, lines: [] };
    }
    flush();
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}
