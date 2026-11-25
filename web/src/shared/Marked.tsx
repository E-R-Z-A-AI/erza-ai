import type { ReactNode } from 'react';
import { Bidi } from './ui.tsx';

// A search passage with its matched words marked; marks are [start, end) offsets into text, in order.
export function Marked({ text, marks, as, className }: { text: string; marks: [number, number][]; as?: 'span' | 'p'; className?: string }) {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const [start, end] of marks) {
    if (start < at || end > text.length) continue;
    parts.push(text.slice(at, start), <mark key={start} className="rounded-sm bg-live-soft font-semibold text-ink [box-decoration-break:clone]">{text.slice(start, end)}</mark>);
    at = end;
  }
  parts.push(text.slice(at));
  return <Bidi as={as} className={className}>{parts}</Bidi>;
}
