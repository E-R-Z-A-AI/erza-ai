import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ArtifactChangeResponse } from '../../../../../contracts/api.ts';
import { Pending, When, cx } from '../../../shared/ui.tsx';
import { diffHunks, inlineSides, type Side } from './diffRows.ts';

const MARK: Record<Side['kind'], string> = { same: ' ', removed: '−', added: '+' };
const GROUND: Record<Side['kind'], string> = { same: '', removed: 'bg-bad-soft', added: 'bg-ok-soft' };
const SR: Record<Side['kind'], string> = { same: '', removed: 'Removed: ', added: 'Added: ' };

function Line({ side, both }: { side: Side | null; both?: boolean }) {
  if (!side) return <div className="bg-sunk/60" aria-hidden />;
  return (
    <div className={cx('grid min-w-0 grid-cols-[3.25rem_1rem_minmax(0,1fr)] font-mono text-note leading-relaxed', GROUND[side.kind])}>
      <span aria-hidden className="pe-2 text-end text-faint tabular-nums select-none">{side.n}</span>
      <span aria-hidden className={cx('select-none', side.kind === 'added' ? 'text-ok' : side.kind === 'removed' ? 'text-bad' : 'text-faint')}>{MARK[side.kind]}</span>
      <span dir="auto" className={cx('bidi pe-3 break-words whitespace-pre-wrap', both && 'min-h-[1.6em]')}><span className="sr-only">{SR[side.kind]}</span>{side.text || ' '}</span>
    </div>
  );
}

// What changed since the restore point before the turn: side by side when there is room, one column otherwise.
export function ChangeView({ change, error, action, onRetry }: { change: ArtifactChangeResponse | null; error: string | null; action?: ReactNode; onRetry: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new ResizeObserver(([entry]) => setWide(entry.contentRect.width >= 860));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const hunks = change?.diff ? diffHunks(change.diff) : [];
  return (
    <div ref={box} className="min-w-0">
      {!change && <div className="p-4"><Pending error={error} failed="Could not compare with the restore point" onRetry={onRetry} label="Comparing with the restore point…" rows={3} shape="rows" /></div>}
      {change && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-rule px-4 py-2 text-meta text-muted">
          <span className="min-w-0 flex-1">
            {change.point ? <>Against the restore point taken <When at={change.point.at} />, before this turn.</> : 'No restore point to compare with.'}
            {change.redacted > 0 && ` ${change.redacted} value${change.redacted === 1 ? '' : 's'} that look like credentials are hidden.`}
          </span>
          {action}
        </div>
      )}
      {change?.reason && <p className="px-4 py-6 text-body text-muted">{change.reason}</p>}
      {hunks.map((h, i) => (
        <section key={i} data-hunk={i} aria-label={`Change ${i + 1} of ${hunks.length}`} tabIndex={-1} className="scroll-mt-24 border-b border-rule focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-live">
          <div className="sticky top-0 z-[1] flex items-baseline gap-2 bg-paper/95 px-4 py-1 text-meta text-faint backdrop-blur-sm">
            <span className="shrink-0 font-medium whitespace-nowrap text-muted">Change {i + 1} of {hunks.length}</span>
            {h.header && <span dir="auto" className="bidi min-w-0 truncate font-mono">{h.header}</span>}
          </div>
          {wide
            ? <div className="grid grid-cols-2 divide-x divide-rule rtl:divide-x-reverse">{h.rows.map((r, n) => <div key={n} className="contents"><Line side={r.left} both /><Line side={r.right} both /></div>)}</div>
            : <div>{inlineSides(h).map((s, n) => <Line key={n} side={s} />)}</div>}
        </section>
      ))}
      {change?.truncated && <p className="px-4 py-3 text-meta text-muted">The change is longer than the size limit for a diff; what is shown stops there.</p>}
    </div>
  );
}
