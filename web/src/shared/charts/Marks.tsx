import { useId } from 'react';
import { cx } from '../ui.tsx';
import type { Mark, Swatch } from './types.ts';

// One pattern per tone and mark, drawn in the tone's colour; a solid mark needs none.
export function MarkDefs({ swatches, prefix }: { swatches: Swatch[]; prefix: string }) {
  const unique = [...new Map(swatches.filter((s) => s.mark !== 'solid').map((s) => [markId(prefix, s), s])).entries()];
  return (
    <defs>
      {unique.map(([id, s]) => (
        <pattern key={id} id={id} className={s.tone} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform={s.mark === 'hatch' ? 'rotate(45)' : undefined}>
          {s.mark === 'hatch' ? <><rect width="6" height="6" fill="currentColor" opacity="0.28" /><rect width="2.4" height="6" fill="currentColor" /></> : <><rect width="6" height="6" fill="currentColor" opacity="0.22" /><circle cx="3" cy="3" r="1.3" fill="currentColor" /></>}
        </pattern>
      ))}
    </defs>
  );
}

export const markId = (prefix: string, s: Swatch): string => `${prefix}-${s.mark}-${s.tone.replace(/[^a-z0-9]/gi, '')}`;
export const markFill = (prefix: string, s: Swatch): string => (s.mark === 'solid' ? 'currentColor' : `url(#${markId(prefix, s)})`);

// The key's square: the same mark as the chart, at swatch size.
export function SwatchMark({ swatch, className }: { swatch: Swatch; className?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg aria-hidden width="10" height="10" viewBox="0 0 10 10" className={cx('shrink-0', swatch.tone, className)}>
      <MarkDefs swatches={[swatch]} prefix={id} />
      <rect width="10" height="10" rx="2" fill={markFill(id, swatch)} />
    </svg>
  );
}

export const mark = (tone: string, m: Mark = 'solid'): Swatch => ({ tone, mark: m });
