import type { ReactNode } from 'react';
import { ticks } from './scale.ts';

export interface PairRow { id: string; label: ReactNode; before: number; after: number | null; text: string; detail: string }

const place = (v: number, top: number) => `calc(${top > 0 ? (v / top) * 100 : 0}% * 0.96 + 2%)`;
const AXIS_TICKS = 5;

export function PairRows({ rows, label, beforeLabel, afterLabel, format }: { rows: PairRow[]; label: string; beforeLabel: string; afterLabel: string; format: (n: number) => string }) {
  const max = Math.max(0, ...rows.flatMap((r) => [r.before, r.after ?? 0]));
  const axis = ticks(max, AXIS_TICKS);
  const top = axis.at(-1)!;
  return (
    <div className="space-y-1">
      <ul aria-label={label} className="divide-y divide-rule">
        {rows.map((r) => (
          <li key={r.id} className="grid grid-cols-1 items-center gap-x-4 gap-y-0.5 py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_4.5rem]">
            <div className="min-w-0 text-body">{r.label}</div>
            <div role="img" aria-label={`${r.detail}. ${beforeLabel} is the hollow dot, ${afterLabel} the solid one.`} className="relative h-5">
              <span className="absolute inset-x-0 top-1/2 h-px bg-rule" />
              {r.after !== null && <span className="absolute top-1/2 h-px bg-chart-1" style={{ insetInlineStart: place(Math.min(r.before, r.after), top), width: `calc(${place(Math.max(r.before, r.after), top)} - ${place(Math.min(r.before, r.after), top)})` }} />}
              <span className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-chart-context bg-bubble rtl:translate-x-1/2" style={{ insetInlineStart: place(r.before, top) }} />
              {r.after !== null && <span className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-bubble bg-chart-1 rtl:translate-x-1/2" style={{ insetInlineStart: place(r.after, top) }} />}
            </div>
            <p className="text-meta text-muted tabular-nums sm:text-end">{r.text}</p>
          </li>
        ))}
      </ul>
      <div aria-hidden className="grid grid-cols-1 gap-x-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_4.5rem]">
        <span className="hidden sm:block" />
        <div className="relative h-4 text-[11px] text-faint">{axis.map((v) => <span key={v} className="absolute -translate-x-1/2 rtl:translate-x-1/2" style={{ insetInlineStart: place(v, top) }}>{format(v)}</span>)}</div>
      </div>
    </div>
  );
}
