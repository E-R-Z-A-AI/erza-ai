import { Archive, ChevronRight, GitBranch, GitMerge, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { IsolationActionResponse, IsolationResponse, IsolationState } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import type { StateLook } from '../../shared/status.ts';
import { Button, Notice, PathText, StateText, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

const STATE: Record<IsolationState, StateLook> = {
  active: { label: 'Not merged yet', tone: 'warn', icon: GitBranch },
  merged: { label: 'Merged', tone: 'ok', icon: GitMerge },
  kept: { label: 'Branch kept', tone: 'neutral', icon: Archive },
  discarded: { label: 'Discarded', tone: 'neutral', icon: Trash2 },
};
type Action = 'merge' | 'keep' | 'discard';

export function DiffText({ text }: { text: string }) {
  return (
    <pre tabIndex={0} dir="ltr" className="max-h-80 overflow-auto border-t border-rule px-3 py-2 font-mono text-meta leading-relaxed whitespace-pre text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-live">
      {text.split('\n').map((line, i) => <span key={i} className={cx('block', line.startsWith('+') && !line.startsWith('+++') ? 'text-ok' : line.startsWith('-') && !line.startsWith('---') ? 'text-bad' : line.startsWith('@@') ? 'text-live' : undefined)}>{line || ' '}</span>)}
    </pre>
  );
}

// Shown only for a session that ran in its own git worktree; for any other session it renders nothing.
export function ReviewChanges({ sessionId, active }: { sessionId: string; active: boolean }) {
  const { data, reload, replace } = useResource<IsolationResponse>(`/api/isolation/sessions/${sessionId}`);
  const [busy, setBusy] = useState<Action | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => { void reload(); }, [active, reload]);

  const w = data?.worktree;
  if (!w) return null;
  const review = data.review;
  const act = async (action: Action) => {
    setBusy(action); setFailure(null); setDone(null);
    try {
      const r = await api<IsolationActionResponse>(`/api/isolation/sessions/${sessionId}/${action}`, { method: 'POST', body: action === 'discard' ? { confirm: true } : {} });
      setConfirming(false);
      setDone(r.message);
      replace({ worktree: r.worktree, review: null });
    } catch (e) { setFailure((e as Error).message); void reload(); }
    finally { setBusy(null); }
  };
  const added = review?.files.reduce((n, f) => n + (f.added ?? 0), 0) ?? 0;
  const removed = review?.files.reduce((n, f) => n + (f.removed ?? 0), 0) ?? 0;

  return (
    <section aria-label="Review changes" className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-caption font-semibold text-muted"><GitBranch aria-hidden className="size-3.5" />Changes kept apart from your project</h3>
      <StateText look={STATE[w.state]} />
      <div className="text-meta text-muted">Branch <code className="break-all">{w.branch}</code>, from commit <code>{w.base.slice(0, 8)}</code>{w.baseBranch ? <> of <code className="break-all">{w.baseBranch}</code></> : null}.</div>
      {w.uncommittedAtStart > 0 && <div className="text-meta text-warn">{w.uncommittedAtStart} uncommitted {w.uncommittedAtStart === 1 ? 'change' : 'changes'} in the main checkout {w.uncommittedAtStart === 1 ? 'was' : 'were'} not copied into it.</div>}
      {w.state === 'active' && <div className="flex min-w-0 text-meta"><PathText path={w.path} /></div>}
      {w.state !== 'active' && w.note && !done && <div className="text-meta text-muted">{w.note}</div>}
      {done && <Notice tone="ok" title="Done">{done}</Notice>}
      {failure && <Notice tone="bad" title="Nothing was changed by that action">{failure}</Notice>}
      {w.state === 'active' && active && <div className="text-meta text-faint">Review changes is shown when the turn has finished.</div>}
      {review && (
        <div className="space-y-2">
          <div className="text-meta font-medium text-muted">Review changes: {review.files.length} {review.files.length === 1 ? 'file' : 'files'}, +{added} −{removed}</div>
          {review.files.length === 0 ? <div className="text-meta text-faint">The copy holds no change against its base.</div> : (
            <ul className="space-y-1">
              {review.files.map((f) => (
                <li key={f.path}>
                  <details className="group rounded-box border border-rule bg-sunk">
                    <summary className="flex cursor-pointer items-baseline gap-1.5 px-2 py-1 select-none">
                      <ChevronRight aria-hidden className="size-3.5 shrink-0 self-center text-muted transition-transform group-open:rotate-90" />
                      <PathText path={f.path} />
                      <span className="ms-auto shrink-0 text-meta text-faint">{f.untracked ? 'new · ' : ''}{f.added === null ? (f.diff === null && !f.truncated ? 'binary' : 'large') : `+${f.added} −${f.removed}`}</span>
                    </summary>
                    {f.diff === null
                      ? <div className="border-t border-rule px-3 py-2 text-meta text-faint">{f.truncated ? 'Past the size limit for a review; open the copy to read it.' : 'A binary file; only text is shown.'}</div>
                      : <DiffText text={f.truncated ? `${f.diff}\n… cut at the size limit` : f.diff} />}
                  </details>
                </li>
              ))}
            </ul>
          )}
          {review.truncated && <div className="text-meta text-faint">The changes are larger than the review limit; some files show no diff.</div>}
          {review.uncommitted > 0 && <div className="text-meta text-muted">{review.uncommitted} {review.uncommitted === 1 ? 'change in the copy is' : 'changes in the copy are'} not committed yet; Merge and Keep commit them on <code className="break-all">{w.branch}</code> first.</div>}
          <div className="flex flex-wrap gap-2">
            <Button tone="primary" icon={GitMerge} busy={busy === 'merge'} disabled={!!busy || !!review.target.problem || review.files.length === 0} onClick={() => void act('merge')}>
              Merge into {review.target.branch ?? 'the current branch'}
            </Button>
            <Button icon={Archive} busy={busy === 'keep'} disabled={!!busy} onClick={() => void act('keep')}>Keep them on a branch only</Button>
            <Button tone="danger" icon={Trash2} disabled={!!busy} onClick={() => setConfirming(true)}>Discard</Button>
          </div>
          {review.target.problem && <div className="text-meta text-warn">{review.target.problem} Merge waits until then.</div>}
          {!review.target.problem && <div className="text-meta text-faint">Merge only fast-forwards or makes a merge commit git can make without conflicts; otherwise it explains and changes nothing.</div>}
          {confirming && (
            <Notice tone="warn" title="Discard the changes of this chat?"
              action={<div className="flex gap-2"><Button tone="danger" busy={busy === 'discard'} onClick={() => void act('discard')}>Discard</Button><Button tone="quiet" onClick={() => setConfirming(false)}>Keep</Button></div>}>
              The copy and the branch <code className="break-all">{w.branch}</code> are deleted, with every change on it.
            </Notice>
          )}
        </div>
      )}
    </section>
  );
}
