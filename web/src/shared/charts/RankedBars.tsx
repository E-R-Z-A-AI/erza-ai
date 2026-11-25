import type { ReactNode } from 'react';
import { cx } from '../ui.tsx';

export interface RankedRow { id: string; label: ReactNode; value: number; shown: string; detail?: ReactNode; onOpen?: () => void; openLabel?: string }

// A ranked list, longest bar first; the numbers are written out, so the bars only make the order visible.
export function RankedBars({ rows, label, columns }: { rows: RankedRow[]; label: string; columns?: boolean }) {
  const max = Math.max(0, ...rows.map((r) => r.value));
  return (
    <ol aria-label={label} className={columns ? 'grid gap-x-8 gap-y-1.5 md:grid-cols-2' : 'space-y-1.5'}>
      {rows.map((r) => {
        const body = (
          <>
            <span className="flex min-w-0 items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-body text-ink">{r.label}</span>
              <span className="shrink-0 text-body font-semibold text-ink tabular-nums">{r.shown}</span>
            </span>
            <span aria-hidden className="mt-1 block h-1.5 overflow-hidden rounded-full bg-sunk">
              <span className="block h-full rounded-full bg-chart-2" style={{ width: `${max ? Math.max(2, (r.value / max) * 100) : 0}%` }} />
            </span>
            {r.detail && <span className="mt-0.5 block truncate text-meta text-muted">{r.detail}</span>}
          </>
        );
        return (
          <li key={r.id}>
            {r.onOpen
              ? <button type="button" onClick={r.onOpen} aria-label={r.openLabel} className={cx('block w-full rounded-box px-2 py-1 text-start transition-colors hover:bg-raised')}>{body}</button>
              : <div className="px-2 py-1">{body}</div>}
          </li>
        );
      })}
    </ol>
  );
}
