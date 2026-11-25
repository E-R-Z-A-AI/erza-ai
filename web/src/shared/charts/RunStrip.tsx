import { useId, useRef, useState } from 'react';
import { cx } from '../ui.tsx';
import { MarkDefs, markFill } from './Marks.tsx';
import type { Swatch } from './types.ts';
import { useRtl } from './useRtl.ts';

export interface Run { key: string; label: string; swatch: Swatch; title: string }

const CELL = 12;
const GAP = 3;

// One square per run, oldest first; each is a stop that says its outcome and when.
export function RunStrip({ runs, label }: { runs: Run[]; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const rtl = useRtl(box);
  const prefix = useId().replace(/:/g, '');
  const [active, setActive] = useState<number | null>(null);
  const width = runs.length * (CELL + GAP) - GAP;
  const at = (i: number) => (rtl ? width - CELL - i * (CELL + GAP) : i * (CELL + GAP));
  return (
    <div ref={box} className="relative inline-flex">
      <svg width={Math.max(width, 1)} height={CELL} role="list" aria-label={label} className="block overflow-visible [direction:ltr]">
        <MarkDefs swatches={runs.map((r) => r.swatch)} prefix={prefix} />
        {runs.map((r, i) => (
          <rect key={r.key} role="listitem" tabIndex={0} aria-label={`${r.title}: ${r.label}`} x={at(i)} y={0} width={CELL} height={CELL} rx={2.5}
            className={cx(r.swatch.tone, 'outline-none focus-visible:stroke-live')} strokeWidth={2} fill={markFill(prefix, r.swatch)}
            onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(i)} onBlur={() => setActive(null)} />
        ))}
      </svg>
      {active !== null && (
        <span role="presentation" className="pointer-events-none absolute bottom-full z-10 mb-1 w-max rounded-box border border-rule-strong bg-paper px-2 py-1 text-meta shadow-pop"
          style={{ left: at(active) + CELL / 2, transform: (active > runs.length / 2) !== rtl ? 'translateX(-100%)' : undefined }}>
          <span className="font-semibold text-ink">{runs[active].label}</span> <span className="text-muted">{runs[active].title}</span>
        </span>
      )}
    </div>
  );
}
