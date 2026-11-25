import { useEffect, useState } from 'react';
import type { CronPreview } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';
import { INPUT, cx } from '../../shared/ui.tsx';
import { dueText } from './look.ts';

// The bridge checks the expression with the same rules a save uses, so the preview never promises what a save refuses.
export function CronField({ expr, timeZone, machineZone, labelClass, onChange }: { expr: string; timeZone: string; machineZone: string; labelClass: string; onChange: (expr: string) => void }) {
  const [preview, setPreview] = useState<CronPreview | null>(null);
  useEffect(() => {
    if (!expr.trim()) { setPreview(null); return; }
    const abort = new AbortController();
    const timer = setTimeout(() => {
      api<CronPreview>('/api/schedules/cron-preview', { method: 'POST', body: { expr, timeZone }, signal: abort.signal })
        .then(setPreview, (e: Error) => { if (!abort.signal.aborted) setPreview({ problem: e.message, next: [] }); });
    }, settings.searchDebounceMs);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [expr, timeZone]);
  return (
    <div>
      <label className={labelClass}>Cron expression: minute, hour, day of month, month, day of week
        <input value={expr} onChange={(e) => onChange(e.target.value)} placeholder="*/15 * * * *" spellCheck={false} className={cx('mt-1 w-64 max-w-full font-mono', INPUT)} />
      </label>
      <p className="mt-1 text-meta text-muted">When both a day of the month and a day of the week are set, either one matching is enough. Under an hour apart needs a daily spend limit.</p>
      {preview?.problem ? <p role="alert" className="mt-1 text-meta text-bad">{preview.problem}</p> : preview?.next.length ? (
        <div className="mt-1 text-meta text-muted">Next runs:
          <ul className="mt-0.5 list-inside list-disc">{preview.next.map((at) => <li key={at}>{dueText(at, timeZone, machineZone)}</li>)}</ul>
        </div>
      ) : null}
    </div>
  );
}
