import { cx } from '../ui.tsx';

export interface MeterRow { label: string; value: number; limit: number | null; figure: string; over?: string | null; none?: string }

export function Meter({ rows, label }: { rows: MeterRow[]; label: string }) {
  return (
    <ul aria-label={label} className="space-y-3">
      {rows.map((r) => {
        const pct = r.limit && r.limit > 0 ? Math.min(100, Math.round((r.value / r.limit) * 100)) : 0;
        return (
          <li key={r.label} className="space-y-1">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-note">
              <span className="text-muted">{r.label}</span>
              <span className={cx('font-medium tabular-nums', r.over ? 'text-warn' : 'text-ink')}>{r.limit === null ? r.none ?? r.figure : r.figure}{r.over && <span className="ms-2 rounded-full bg-warn-soft px-2 py-0.5 text-caption">{r.over}</span>}</span>
            </div>
            {r.limit !== null && <div role="progressbar" aria-label={r.label} aria-valuemin={0} aria-valuemax={r.limit} aria-valuenow={Math.min(r.value, r.limit)} aria-valuetext={r.figure} className="h-1.5 overflow-hidden rounded-full bg-bubble-hi"><div className="h-full rounded-full bg-chart-1" style={{ width: `${pct}%` }} /></div>}
          </li>
        );
      })}
    </ul>
  );
}
