import { Check, KanbanSquare, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { workStatus, type ProjectsResponse, type WorkStatus } from '../../../../contracts/api.ts';
import { ApiError } from '../../shared/api.ts';
import { Bidi, Button, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { boardApi } from './boardApi.ts';
import { prefixOf } from './prefix.ts';

export const STATUS_LABEL: Record<WorkStatus, string> = { backlog: 'To do', todo: 'To do', in_progress: 'In progress', in_review: 'Waiting for your review', blocked: 'Blocked', done: 'Done' };

// The board card a session works on, beside its conversation: the card's state and the person's two answers to it.
export function SessionCard({ projectId, sessionId, onGo }: { projectId: string; sessionId: string; onGo?: (view: string) => void }) {
  const { data, reload } = useResource<ProjectsResponse>('/api/projects');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const project = data?.projects.find((p) => p.id === projectId);
  const item = project?.items.find((i) => i.sessionIds?.includes(sessionId));
  if (!project || !item) return null;
  const status = workStatus(item);
  const set = async (next: WorkStatus) => {
    setBusy(next);
    setError(null);
    try { await (next === 'done' ? boardApi.done(projectId, item.id) : boardApi.move(projectId, item.id, next)); await reload(); } catch (e) { setError(e instanceof ApiError && (e.code === 'gate-blocked' || e.code === 'needs-reason') ? 'This card needs a look before it is done. Open it on the Board: the review panel says why.' : (e as Error).message); } finally { setBusy(null); }
  };
  return (
    <section aria-label="Board card" className="space-y-2 surface rounded-panel p-4">
      <div className="flex items-center justify-between gap-2 text-meta">
        <span className="font-mono text-faint">{prefixOf(project.name)}-{item.number ?? '?'}</span>
        <span className={cx('rounded-full px-2.5 py-0.5 text-caption font-medium', status === 'in_review' ? 'bg-warn-soft text-warn' : status === 'blocked' ? 'bg-bad-soft text-bad' : 'bg-bubble-hi text-muted')}>{STATUS_LABEL[status]}</span>
      </div>
      <Bidi as="p" className="text-body text-ink">{item.text}</Bidi>
      {error && <p role="alert" className="text-note text-bad">{error}</p>}
      <div className="flex flex-wrap gap-1.5">
        {status === 'in_review' && <Button tone="primary" icon={Check} busy={busy === 'done'} onClick={() => void set('done')}>Mark done</Button>}
        {(status === 'in_review' || status === 'blocked' || status === 'done') && <Button tone="quiet" icon={RotateCcw} busy={busy === 'todo'} onClick={() => void set('todo')}>Back to to do</Button>}
        {onGo && <Button tone="quiet" icon={KanbanSquare} onClick={() => onGo('work')}>Board</Button>}
      </div>
    </section>
  );
}
