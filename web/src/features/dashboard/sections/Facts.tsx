import type { ReactNode } from 'react';
import { cx } from '../../../shared/ui.tsx';

// The few figures beside a chart that it cannot show: a share with its count, a typical value with its tail.
export function Facts({ label, children }: { label: string; children: ReactNode }) {
  return <dl aria-label={label} className="grid min-w-0 grid-cols-2 content-start gap-4 border-rule lg:grid-cols-1 lg:border-s lg:ps-6 [&>p]:col-span-full [&>div:has(ol)]:col-span-full">{children}</dl>;
}

export function Fact({ term, value, note, tone }: { term: string; value: ReactNode; note?: ReactNode; tone?: 'warn' | 'bad' }) {
  return (
    <div className="min-w-0">
      <dt className="text-meta text-muted">{term}</dt>
      <dd className={cx('display text-title-lg leading-tight font-normal tabular-nums', tone === 'warn' ? 'text-warn' : tone === 'bad' ? 'text-bad' : 'text-ink')}>{value}</dd>
      {note && <dd className="text-meta text-muted">{note}</dd>}
    </div>
  );
}
