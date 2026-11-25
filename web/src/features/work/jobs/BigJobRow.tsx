import type { EpicRollup } from '../../../../../contracts/agile.ts';
import { SplitBar } from '../../../shared/charts/index.ts';
import { Bidi, cx } from '../../../shared/ui.tsx';
import { workHref } from '../nav/index.ts';
import { jobLine, jobSplit, jobStateWords, moneyLine } from './jobWords.ts';

export function BigJobRow({ r, projectId, prefix }: { r: EpicRollup; projectId: string; prefix: string }) {
  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-mono text-meta text-faint">{prefix}-{r.number}</span>
        <a href={workHref(projectId, 'jobs', r.epicId)} className="min-w-0 text-body font-medium break-words text-ink hover:underline"><Bidi>{r.title}</Bidi></a>
        <span className={cx('ms-auto rounded-full px-2.5 py-0.5 text-caption font-medium', r.state === 'ready-to-close' && r.status !== 'done' ? 'bg-ok-soft text-ok' : 'bg-bubble-hi text-muted')}>{jobStateWords(r)}</span>
      </div>
      <SplitBar split={jobSplit(r)} />
      <p className="flex flex-wrap justify-between gap-x-4 text-note text-muted"><span>{jobLine(r)}</span><span className="tabular-nums">{moneyLine(r)}</span></p>
    </li>
  );
}
