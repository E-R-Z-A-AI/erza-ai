import { CheckCircle2, ChevronRight, Loader2, XCircle } from 'lucide-react';
import { useId, useState } from 'react';
import { cx } from '../../shared/ui.tsx';
import type { ToolStep } from './workRuns.ts';

const looksLikePath = (s: string) => /^([a-zA-Z]:[\/]|\/|\.{0,2}[\/])|[\/][^\s]+\.[a-z0-9]{1,6}$/i.test(s.trim()) && !/\s{2,}|\n/.test(s);
const target = (s: string) => (looksLikePath(s) ? s.split(/[\/]/).slice(-3).join('/') : s);

export function ToolLine({ step }: { step: ToolStep }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const Icon = step.isError ? XCircle : step.done ? CheckCircle2 : Loader2;
  const state = step.isError ? 'failed' : step.done ? 'done' : 'running';
  const label = step.isError ? 'Error' : 'Result';
  const row = (
    <>
      <Icon aria-hidden className={cx('size-4 shrink-0', step.isError ? 'text-bad' : step.done ? 'text-ok' : 'animate-spin text-live')} />
      <span className={cx('shrink-0 font-medium', step.isError && 'text-bad')}>{step.name || 'tool'}</span>
      <code dir="auto" className="bidi min-w-0 flex-1 truncate text-start text-muted" title={step.summary}>{step.summary ? target(step.summary) : ''}</code>
      {step.allowedBy && <span className="shrink-0 text-meta text-faint">{step.allowedBy}</span>}
      <span className={cx('shrink-0 text-meta', step.isError ? 'font-semibold text-bad' : 'text-faint')}>{state}</span>
    </>
  );
  if (!step.output?.trim()) return <div className="flex items-center gap-2 px-3 py-1.5 text-note">{row}</div>;
  return (
    <div>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-start text-note hover:bg-sunk">
        {row}
        <ChevronRight aria-hidden className={cx('size-3.5 shrink-0 text-faint transition-transform rtl:-scale-x-100', open && 'rotate-90')} />
        <span className="sr-only">{open ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}</span>
      </button>
      {open && <pre id={id} tabIndex={0} aria-label={label} dir="auto" className="bidi mx-3 mb-2 max-h-80 overflow-auto rounded-box bg-sunk px-3 py-2 text-meta leading-relaxed whitespace-pre-wrap text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-live">{step.output}</pre>}
    </div>
  );
}
