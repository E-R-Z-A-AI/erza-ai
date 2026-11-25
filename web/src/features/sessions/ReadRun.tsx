import { ChevronRight, Eye } from 'lucide-react';
import { useId, useState } from 'react';
import { cx } from '../../shared/ui.tsx';
import { ToolLine } from './ToolLine.tsx';
import { runSummary, type ToolStep } from './workRuns.ts';

export function ReadRun({ tools }: { tools: ToolStep[] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (tools.length === 1) return <ToolLine step={tools[0]} />;
  return (
    <div>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-3 py-1.5 text-start text-note text-muted hover:bg-sunk hover:text-ink">
        <Eye aria-hidden className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate font-medium">{runSummary(tools)}</span>
        <ChevronRight aria-hidden className={cx('size-3.5 shrink-0 text-faint transition-transform rtl:-scale-x-100', open && 'rotate-90')} />
      </button>
      {open && <div id={id} className="ms-3 divide-y divide-rule border-s border-rule">{tools.map((t) => <ToolLine key={t.key} step={t} />)}</div>}
    </div>
  );
}
