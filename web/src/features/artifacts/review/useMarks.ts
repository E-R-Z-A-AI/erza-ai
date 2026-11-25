import { useEffect, type RefObject } from 'react';
import { domRange } from './selection.ts';

export interface Mark { id: string; start: number; end: number }

// Commented passages are painted with the CSS Highlight API, so the file's own markup is never touched. A browser
// without it shows the comments beside the file all the same.
export function useMarks(root: RefObject<HTMLElement | null>, marks: Mark[], active: string | null, version: unknown): void {
  const key = marks.map((m) => `${m.id}:${m.start}:${m.end}`).join('|');
  useEffect(() => {
    const el = root.current;
    if (!el || typeof Highlight === 'undefined' || !CSS.highlights) return;
    const all: Range[] = [];
    const chosen: Range[] = [];
    for (const m of marks) {
      const range = domRange(el, m.start, m.end);
      if (range) (m.id === active ? chosen : all).push(range);
    }
    CSS.highlights.set('review', new Highlight(...all));
    CSS.highlights.set('review-active', new Highlight(...chosen));
    return () => { CSS.highlights.delete('review'); CSS.highlights.delete('review-active'); };
  }, [root, key, active, version]);
}
