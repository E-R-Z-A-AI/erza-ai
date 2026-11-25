import { ChevronRight, History, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import type { RestoreActionResponse, RestoreChange, RestoreChangesResponse, RestorePoint, RestorePointsResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { plural, when } from '../../shared/format.ts';
import { Button, Notice, PathText, When } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { DiffText } from '../isolation/index.ts';
import { PutBackFile } from './PutBackFile.tsx';

const KIND: Record<RestoreChange['kind'], string> = { added: 'new since', changed: 'changed', deleted: 'deleted since' };

function label(p: RestorePoint): string {
  if (p.kind === 'before-restore') return 'Before going back';
  const [first, ...later] = p.turns;
  return `Before turn ${first.turn} of ${first.title}${later.length ? `, and ${plural(later.length, 'later turn')} that changed nothing` : ''}`;
}

function FileRow({ c, projectId, point, shown, onDone }: { c: RestoreChange; projectId: string; point: RestorePoint; shown: string; onDone: (r: { tone: 'ok' | 'bad'; text: string }) => void }) {
  return (
    <li>
      <details className="group rounded-box border border-rule bg-sunk">
        <summary className="flex cursor-pointer items-baseline gap-1.5 px-2 py-1 select-none">
          <ChevronRight aria-hidden className="size-3.5 shrink-0 self-center text-muted transition-transform group-open:rotate-90" />
          <PathText path={c.path} />
          <span className="ms-auto shrink-0 text-meta text-faint">{KIND[c.kind]}{c.added === null ? '' : ` +${c.added} −${c.removed}`}</span>
        </summary>
        <div className="space-y-1 border-t border-rule px-3 py-2 text-meta text-muted">
          <div>{c.note}</div>
          <PutBackFile projectId={projectId} pointId={point.id} pointAt={point.at} path={c.path} shown={shown} byAgent={!!c.by} onDone={onDone} />
        </div>
        {c.diff !== null ? <DiffText text={c.truncated ? `${c.diff}\n… cut at the size limit` : c.diff} /> : c.kind !== 'deleted' && <div className="border-t border-rule px-3 py-2 text-meta text-faint">{c.truncated ? 'Past the size limit for a diff.' : 'A binary file; only text is shown.'}</div>}
      </details>
    </li>
  );
}

// Restore points of a project; given a session, only the points before its turns.
export function RestorePoints({ projectId, sessionId }: { projectId: string; sessionId?: string }) {
  const base = `/api/projects/${projectId}/restore-points`;
  const { data, error, reload } = useResource<RestorePointsResponse>(base);
  const [open, setOpen] = useState<RestoreChangesResponse | null>(null);
  const [confirm, setConfirm] = useState<{ include: 'agent' | 'all' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);

  const points = (data?.points ?? []).filter((p) => !sessionId || p.turns.some((t) => t.sessionId === sessionId));
  const skipped = data?.skipped && (!sessionId || data.skipped.sessionId === sessionId) ? data.skipped : null;
  const look = async (id: string) => {
    setResult(null); setConfirm(null);
    if (open?.point.id === id) { setOpen(null); return; }
    try { setOpen(await api<RestoreChangesResponse>(`${base}/${id}`)); } catch (e) { setResult({ tone: 'bad', text: (e as Error).message }); }
  };
  const agent = open?.changes.filter((c) => c.by) ?? [];
  const yours = open?.changes.filter((c) => !c.by) ?? [];
  const count = !confirm ? 0 : confirm.include === 'all' ? agent.length + yours.length : agent.length;
  const goBack = async () => {
    if (!open || !confirm) return;
    setBusy(true);
    try {
      const r = await api<RestoreActionResponse>(`${base}/${open.point.id}/restore`, { method: 'POST', body: { include: confirm.include, confirm: true, count, shown: open.shown } });
      setResult({ tone: 'ok', text: r.message });
      setOpen(null);
    } catch (e) { setResult({ tone: 'bad', text: (e as Error).message }); }
    finally { setBusy(false); setConfirm(null); void reload(); }
  };
  const doneOne = (r: { tone: 'ok' | 'bad'; text: string }) => { setResult(r); if (r.tone === 'ok') setOpen(null); void reload(); };

  // A session in a separate copy, or one that started before restore points existed, has none to show.
  if (sessionId && data && !points.length && !skipped && !result) return null;
  return (
    <section aria-label="Restore points" className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-caption font-semibold text-muted"><History aria-hidden className="size-3.5" />Restore points</h3>
      <p className="text-meta text-faint">Taken before each agent turn, outside the project. They hold the files in the project folder only: not what a command changed elsewhere on this computer, not databases, not anything sent over the network.</p>
      {error && <div className="text-meta text-bad">Restore points could not be read: {error}</div>}
      {skipped && <div className="text-meta text-warn">No restore point{skipped.turn ? ` at turn ${skipped.turn}` : ''} ({when(skipped.at)}): {skipped.reason}</div>}
      {result && <Notice tone={result.tone} title={result.tone === 'ok' ? 'Done' : 'Not done'}>{result.text}</Notice>}
      {data && points.length === 0 && !skipped && <div className="text-meta text-faint">None yet.</div>}
      <ul className="space-y-2">
        {points.map((p) => (
          <li key={p.id} className="space-y-2">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-body">{label(p)}</span>
              <span className="text-meta text-faint"><When at={p.at} /> · {p.changedSince === null ? 'not compared' : `${plural(p.changedSince, 'file')} changed since`}</span>
              <Button tone="quiet" className="ms-auto" aria-expanded={open?.point.id === p.id} onClick={() => void look(p.id)}>{open?.point.id === p.id ? 'Hide' : 'See what changed'}</Button>
            </div>
            {open?.point.id === p.id && (
              <div className="space-y-2">
                {open.changes.length === 0 && <div className="text-meta text-faint">The folder is the same as at this restore point.</div>}
                {agent.length > 0 && <div className="text-meta font-medium text-muted">Changed by chats: {agent.length}</div>}
                <ul className="space-y-1">{agent.map((c) => <FileRow key={c.path} c={c} projectId={projectId} point={open.point} shown={open.shown} onDone={doneOne} />)}</ul>
                {yours.length > 0 && <div className="text-meta font-medium text-muted">Yours, or ERZA cannot tell who changed them: {yours.length}</div>}
                <ul className="space-y-1">{yours.map((c) => <FileRow key={c.path} c={c} projectId={projectId} point={open.point} shown={open.shown} onDone={doneOne} />)}</ul>
                {open.truncated && <div className="text-meta text-faint">The changes are larger than the diff limit; some files show no diff.</div>}
                {open.changes.length > 0 && !confirm && <Button icon={RotateCcw} onClick={() => setConfirm({ include: 'agent' })}>Go back to this point</Button>}
                {confirm && (
                  <Notice tone="warn" title={`Put back ${plural(count, 'file')}?`}
                    action={<div className="flex gap-2"><Button tone="danger" busy={busy} disabled={count === 0} onClick={() => void goBack()}>Put back {plural(count, 'file')}</Button><Button tone="quiet" onClick={() => setConfirm(null)}>Cancel</Button></div>}>
                    <div className="space-y-1">
                      <div>They become as they were {when(open.point.at)}. The present state is saved as a restore point first, so this can be undone.</div>
                      {yours.length > 0 && (
                        <fieldset className="space-y-0.5">
                          <legend className="text-meta text-muted">{plural(yours.length, 'file')} changed by you, or by someone ERZA cannot tell:</legend>
                          <label className="flex items-center gap-1.5"><input type="radio" name="yours" checked={confirm.include === 'agent'} onChange={() => setConfirm({ include: 'agent' })} />Keep mine</label>
                          <label className="flex items-center gap-1.5"><input type="radio" name="yours" checked={confirm.include === 'all'} onChange={() => setConfirm({ include: 'all' })} />Put these back too</label>
                        </fieldset>
                      )}
                    </div>
                  </Notice>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
