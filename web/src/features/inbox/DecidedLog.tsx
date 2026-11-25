import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import type { AuditResponse } from '../../../../contracts/api.ts';
import { when } from '../../shared/format.ts';
import { settings } from '../../shared/settings.ts';
import { Bidi, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { decided, SPANS, type Span } from './decided.ts';

// The other half of the Inbox: what you already settled, read back from Activity only when opened.
export function DecidedLog() {
  const [open, setOpen] = useState(false);
  const [span, setSpan] = useState<Span>('week');
  const { data, error } = useResource<AuditResponse>(open ? `/api/audit?limit=${settings.decidedAuditRows}` : null);
  const rows = data ? decided(data.rows, span) : [];
  return (
    <section aria-label="Decided" className="space-y-3">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex min-h-7 items-center gap-1.5 text-heading font-semibold text-ink">
        <ChevronRight aria-hidden className={cx('size-4 transition-transform', open && 'rotate-90 rtl:-rotate-90')} />Decided
      </button>
      {open && (
        <>
          <div role="group" aria-label="When" className="flex flex-wrap gap-1.5">
            {SPANS.map((s) => (
              <button key={s.id} type="button" aria-pressed={span === s.id} onClick={() => setSpan(s.id)}
                className={cx('inline-flex h-7 items-center rounded-full px-3 text-note font-medium transition-colors', span === s.id ? 'bg-bubble-press text-ink' : 'bg-bubble text-muted hover:bg-bubble-hi hover:text-ink')}>{s.label}</button>
            ))}
          </div>
          {error ? <p className="text-note text-bad">{error}</p>
            : !data ? <p role="status" className="text-note text-muted">Reading Activity…</p>
            : rows.length === 0 ? <p className="text-note text-muted">Nothing decided in this span.</p>
            : (
              <ul className="divide-y divide-rule border-y border-rule">
                {rows.map((r) => (
                  <li key={r.seq} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2 text-body">
                    <span className="font-medium text-ink">{r.action[0].toUpperCase() + r.action.slice(1)}</span>
                    {r.outcome && <span className="text-note text-muted">{r.outcome}</span>}
                    {r.detail && <Bidi className="min-w-0 basis-full truncate text-meta text-faint">{r.detail}</Bidi>}
                    <span className="ms-auto text-meta text-faint">{when(r.at)}</span>
                  </li>
                ))}
              </ul>
            )}
        </>
      )}
    </section>
  );
}
