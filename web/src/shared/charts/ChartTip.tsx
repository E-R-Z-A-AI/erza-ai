import { SwatchMark } from './Marks.tsx';
import type { Swatch } from './types.ts';

const EDGE_PX = 110;

export interface TipRow { swatch: Swatch; label: string; value: string | null }

// Exact values for the bucket under the pointer or focus; it never takes focus itself, so arrows keep moving.
export function ChartTip({ x, width, title, rows, total, note, hint }: { x: number; width: number; title: string; rows: TipRow[]; total: string | null; note: string | null; hint: string | null }) {
  const anchor = x < EDGE_PX ? 'start' : x > width - EDGE_PX ? 'end' : 'middle';
  const shift = anchor === 'start' ? '0' : anchor === 'end' ? '-100%' : '-50%';
  return (
    <div role="presentation" className="pointer-events-none absolute bottom-full z-10 mb-1 w-max max-w-64 rounded-box border border-rule-strong bg-paper px-3 py-2 text-meta shadow-pop" style={{ left: x, transform: `translateX(${shift})` }}>
      <div className="font-semibold text-ink">{title}</div>
      {rows.length > 0 && (
        <dl className="mt-1 grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-0.5">
          {rows.map((r) => (
            <div key={r.label} className="contents">
              <SwatchMark swatch={r.swatch} />
              <dt className="text-muted">{r.label}</dt>
              <dd className="text-end text-ink tabular-nums">{r.value ?? 'not reported'}</dd>
            </div>
          ))}
          {total !== null && <><span /><dt className="border-t border-rule pt-0.5 text-muted">Total</dt><dd className="border-t border-rule pt-0.5 text-end font-semibold text-ink tabular-nums">{total}</dd></>}
        </dl>
      )}
      {note && <p className="mt-1 text-muted">{note}</p>}
      {hint && <p className="mt-1 text-faint">{hint}</p>}
    </div>
  );
}
