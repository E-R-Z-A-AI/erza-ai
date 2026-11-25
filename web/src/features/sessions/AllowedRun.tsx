import { ChevronRight, ShieldCheck } from 'lucide-react';
import { useId, useState } from 'react';
import { cx } from '../../shared/ui.tsx';
import { allowedBy, type AllowedStep } from './allowedFold.ts';

export function AllowedRun({ steps }: { steps: AllowedStep[] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-3 py-1.5 text-start text-note text-muted hover:bg-sunk hover:text-ink">
        <ShieldCheck aria-hidden className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate font-medium">{steps.length === 1 ? `1 request ${allowedBy(steps[0].event)}` : `${steps.length} requests allowed by your rules and policy`}</span>
        <ChevronRight aria-hidden className={cx('size-3.5 shrink-0 text-faint transition-transform rtl:-scale-x-100', open && 'rotate-90')} />
      </button>
      {open && (
        <ul id={id} className="ms-3 divide-y divide-rule border-s border-rule">
          {steps.map((s) => (
            <li key={s.key} title={s.event.reason} className="flex items-center gap-2 px-3 py-1.5 text-note">
              <span className="shrink-0 font-medium">{s.event.tool}</span>
              <code dir="auto" className="bidi min-w-0 flex-1 truncate text-muted">{s.event.summary}</code>
              <span className="shrink-0 text-meta text-faint">{allowedBy(s.event)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
