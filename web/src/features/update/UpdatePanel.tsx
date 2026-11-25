import { ArrowUpCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { VersionStatus } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { toastError } from '../../shared/toast.tsx';
import { Button, Notice, StateText, When } from '../../shared/ui.tsx';
import { RestartFlow } from './RestartFlow.tsx';
import { releaseLine, UpdateAction } from './UpdateAction.tsx';
import type { useRestart } from './useRestart.ts';
import { shortCommit, useVersion } from './useVersion.ts';

const NEWER = { label: 'Newer', tone: 'warn', icon: ArrowUpCircle } as const;

// Set by the rail's line, so Settings opens with this panel in view.
let revealNext = false;
export const revealUpdate = () => { revealNext = true; };

// The version facts for "This computer": what runs, what the folder holds, and the one action that takes it up.
export function UpdatePanel({ restart }: { restart: ReturnType<typeof useRestart> }) {
  const version = useVersion();
  const [checking, setChecking] = useState(false);
  const v = version.data;
  const busy = restart.phase === 'working' || restart.phase === 'waiting';
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!v || !revealNext) return;
    revealNext = false;
    box.current?.scrollIntoView({ block: 'center' });
  }, [v]);

  const check = async () => {
    setChecking(true);
    try { version.replace(await api<VersionStatus>('/api/lifecycle/version?fresh=1')); } catch (e) { toastError('Could not compare the folder', e); } finally { setChecking(false); }
  };

  if (!v) return version.error ? <p className="text-body text-muted">The version could not be read: {version.error}</p> : null;
  const running = shortCommit(v.running.commit);
  const failed = v.lastRestart && !v.lastRestart.ok ? v.lastRestart : null;
  return (
    <div ref={box} className="space-y-3 border-b border-rule px-4 py-3.5">
      {v.state === 'newer' && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <StateText look={NEWER} />
          <span className="min-w-[min(100%,16rem)] flex-1 text-body font-medium text-ink">{v.summary}</span>
          <UpdateAction v={v} busy={busy} onUpdate={() => void restart.start('update')} />
        </div>
      )}
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {v.release ? (
          <p className="min-w-0 flex-1 text-meta text-muted">
            Runs {releaseLine(v.release)}. Started <When at={v.running.startedAt} />.{' '}
            {v.release.checkedAt ? <>Update feed checked <When at={v.release.checkedAt} />.</> : 'The update feed was not checked yet.'}
          </p>
        ) : (
        <p className="min-w-0 flex-1 text-meta text-muted">
          Runs {running ? <span className="font-mono">{running}</span> : 'code outside git'}
        {v.running.dirty && ' with uncommitted changes'}{v.running.subject && <>: {v.running.subject}</>}.
        {' '}Started <When at={v.running.startedAt} />. Page built {v.running.build ? <><When at={v.running.build.builtAt} />{v.running.build.commit && <> from <span className="font-mono">{shortCommit(v.running.build.commit)}</span></>}</> : 'without a stamp'}.
          {' '}Checked <When at={v.checkedAt} />.
        </p>
        )}
        <Button tone="quiet" busy={checking} onClick={() => void check()}>Check now</Button>
      </div>
      {v.state === 'newer' && (
        <ul className="max-w-[80ch] space-y-1 text-body text-ink">
          {v.changes.map((c) => <li key={c.kind}>{c.text}.</li>)}
          {v.commits.shown.map((c) => (
            <li key={c.hash} className="flex min-w-0 gap-2 ps-3"><span className="shrink-0 font-mono text-note text-muted">{c.hash}</span><span className="min-w-0 break-words">{c.subject}</span></li>
          ))}
          {v.commits.count > v.commits.shown.length && <li className="ps-3 text-muted">and {v.commits.count - v.commits.shown.length} more</li>}
        </ul>
      )}
      {v.note && <p className="max-w-[80ch] text-meta text-muted">{v.note}</p>}
      {failed && <Notice tone="warn" title="The last restart did not finish">{failed.detail}</Notice>}
      <RestartFlow restart={restart} kind="update" />
    </div>
  );
}
