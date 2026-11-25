import { Table2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cx } from '../ui.tsx';
import { SwatchMark } from './Marks.tsx';
import type { ChartState, Swatch } from './types.ts';

export interface KeyItem { swatch: Swatch; label: string; value?: string }

// A chart's title, its key with totals, its readable states, and the switch to the same numbers as a table.
export function ChartFrame({ title, level = 3, figure, keys, state, table, actions, note, children, className }: {
  title: string; level?: 2 | 3; figure?: ReactNode; keys?: KeyItem[]; state: ChartState; table?: ReactNode; actions?: ReactNode; note?: ReactNode; children: ReactNode; className?: string;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <figure className={cx('min-w-0 space-y-2.5', className)}>
      <figcaption className="flex items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0 flex-1">
          {level === 2 ? <h2 className="text-body font-semibold text-ink">{title}</h2> : <h3 className="text-body font-semibold text-ink">{title}</h3>}
          {figure && <div className="text-meta text-muted">{figure}</div>}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {actions}
          {state.kind === 'ok' && table !== undefined && (
            <button type="button" aria-pressed={asTable} onClick={() => setAsTable(!asTable)}
              className={cx('inline-flex h-7 items-center gap-1.5 rounded-box px-2 text-meta font-medium transition-colors', asTable ? 'bg-sunk text-ink' : 'text-muted hover:bg-sunk hover:text-ink')}>
              <Table2 aria-hidden className="size-3.5" />Show as table
            </button>
          )}
        </div>
      </figcaption>
      {state.kind !== 'ok'
        ? <p className="rounded-box border border-dashed border-rule-strong px-3 py-6 text-center text-body text-muted">{state.text}</p>
        : (
          <>
            {keys && keys.length > 0 && (
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-meta" aria-label={`${title}: key`}>
                {keys.map((k) => (
                  <li key={k.label} className="inline-flex items-center gap-1.5">
                    <SwatchMark swatch={k.swatch} /><span className="text-muted">{k.label}</span>{k.value && <span className="font-semibold text-ink tabular-nums">{k.value}</span>}
                  </li>
                ))}
              </ul>
            )}
            {asTable && table !== undefined ? table : children}
          </>
        )}
      {note && <div className="text-meta text-muted">{note}</div>}
    </figure>
  );
}
