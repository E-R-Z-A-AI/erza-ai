import { ArrowUpCircle } from 'lucide-react';
import { Button, cx } from '../../shared/ui.tsx';
import { RestartFlow } from './RestartFlow.tsx';
import { UpdateAction } from './UpdateAction.tsx';
import { revealUpdate } from './UpdatePanel.tsx';
import { useRestart, useRestartedNotice } from './useRestart.ts';
import { useVersion } from './useVersion.ts';

// One quiet line at the foot of the rail while the folder holds a newer ERZA; it opens in the rail, a collapsed rail goes to Settings.
export function RailUpdate({ compact, onOpen }: { compact?: boolean; onOpen: () => void }) {
  const { data: v } = useVersion();
  const restart = useRestart();
  useRestartedNotice(v);
  if (v?.state !== 'newer') return null;
  const short = v.release?.newer ? `ERZA ${v.release.newer.version} is out` : v.commits.count ? `Newer ERZA: ${v.commits.count} change${v.commits.count === 1 ? '' : 's'}` : 'Newer ERZA in its folder';
  const busy = restart.phase === 'working' || restart.phase === 'waiting';
  return (
    <details data-rail-update className="group relative w-full min-w-0 basis-full text-meta">
      <summary title={compact ? short : undefined} onClick={compact ? (e) => { e.preventDefault(); revealUpdate(); onOpen(); } : undefined}
        className={cx('flex cursor-pointer items-center gap-2 rounded-box py-1 text-rail-ink select-none hover:bg-rail-hover', compact ? 'justify-center' : 'px-1.5')}>
        <ArrowUpCircle aria-hidden className="size-4 shrink-0" />
        <span className={cx('truncate', compact && 'sr-only')}>{short}</span>
      </summary>
      <div className="surface mt-1 max-h-[55dvh] w-full space-y-3 overflow-y-auto rounded-panel p-3 text-body">
        <p className="font-medium text-ink">{v.summary}</p>
        <ul className="max-h-48 space-y-1 overflow-y-auto text-meta">
          {v.changes.map((c) => <li key={c.kind} className="text-ink">{c.text}.</li>)}
          {v.commits.shown.map((c) => (
            <li key={c.hash} className="flex min-w-0 gap-2"><span className="shrink-0 font-mono text-note text-muted">{c.hash}</span><span className="min-w-0 break-words text-ink">{c.subject}</span></li>
          ))}
          {v.commits.count > v.commits.shown.length && <li className="text-muted">and {v.commits.count - v.commits.shown.length} more</li>}
        </ul>
        {v.note && <p className="text-meta text-muted">{v.note}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <UpdateAction v={v} busy={busy} onUpdate={() => void restart.start('update')} />
          <Button tone="quiet" onClick={() => { revealUpdate(); onOpen(); }}>More in Settings</Button>
          <Button tone="quiet" onClick={(e) => e.currentTarget.closest('details')?.removeAttribute('open')}>Close</Button>
        </div>
        <RestartFlow restart={restart} kind="update" />
      </div>
    </details>
  );
}
