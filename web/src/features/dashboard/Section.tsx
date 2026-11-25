import type { ReactNode } from 'react';
import { cx } from '../../shared/ui.tsx';

// One question per section: its heading, a line saying what the numbers cover, then the answer.
export function Section({ id, title, lead, actions, children, className }: { id: string; title: string; lead?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section aria-labelledby={id} className={cx('min-w-0 space-y-3', className)}>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h2 id={id} className="text-title font-semibold text-ink">{title}</h2>
          {lead && <p className="mt-0.5 max-w-[80ch] text-meta text-muted">{lead}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

// A lit surface for a section's charts; a section has one, never one inside another.
export function Sheet({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('min-w-0 surface rounded-panel p-4 shadow-card sm:p-5', className)}>{children}</div>;
}
