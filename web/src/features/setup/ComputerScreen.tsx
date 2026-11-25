import { RotateCw } from 'lucide-react';
import { Button, Notice } from '../../shared/ui.tsx';
import { allReady, type ScreenProps } from './screen.ts';
import { SetupRowView } from './SetupRowView.tsx';

// Rows about this computer itself rather than a program on it: ready, never "found".
const STANDING = new Set(['windows', 'disk', 'isolation']);

export function ComputerScreen({ data, w, skipped, onSkip, onAsk, recheck, checking, watching }: ScreenProps) {
  return (
    <div className="space-y-4">
      <p className="max-w-[60ch] text-body text-muted">{w.computer.sub}</p>
      {allReady(data.computer) ? <Notice tone="ok" title={w.allReady} /> : !data.winget && <Notice tone="neutral" title={w.computer.pageOnly} />}
      <RecheckLine w={w} at={data.checkedAt} checking={checking} recheck={recheck} />
      <ul aria-label={w.steps.computer} className="list-none divide-y divide-rule border-y border-rule p-0">
        {data.computer.map((r) => <SetupRowView key={r.id} row={r} w={w} stateLabel={r.state === 'pass' && !STANDING.has(r.id) ? w.found : undefined} waiting={watching.includes(r.id)} skipped={skipped.includes(r.id)} onSkip={(on) => onSkip(r.id, on)} onAsk={onAsk} />)}
      </ul>
    </div>
  );
}

export function RecheckLine({ w, at, checking, recheck }: Pick<ScreenProps, 'w' | 'checking' | 'recheck'> & { at: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <span role="status" className="text-meta text-faint">{checking ? w.checking : <>{w.checkedAt} <time dateTime={at}>{new Intl.DateTimeFormat(w.locale, { timeStyle: 'short' }).format(new Date(at))}</time></>}</span>
      <Button tone="quiet" icon={RotateCw} busy={checking} onClick={() => void recheck()}>{w.checkAgain}</Button>
    </div>
  );
}
