import { ClipboardList } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { PlanResponse, PlanState } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';
import { Bidi, Button, Panel } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { whileVisible } from '../../shared/visible.ts';

const LIVE: PlanState[] = ['planning', 'running'];
const SAYS: Record<PlanState, string> = { planning: 'Planning', refused: 'Refused', 'awaiting-approval': 'Waiting for you', running: 'Running', done: 'Done', failed: 'Stopped', rejected: 'Rejected', cancelled: 'Cancelled', interrupted: 'Interrupted' };

// The plan a planner session wrote, for the person to approve or reject; renders nothing for any other session.
export function PlanPanel({ sessionId, onOpen }: { sessionId: string; onOpen: (id: string) => void }) {
  const { data, reload } = useResource<PlanResponse>(`/api/plans/${sessionId}`);
  const plan = data?.plan ?? null;
  // A planner's plan exists from the moment it is asked for, so a session with none never gets one: nothing to follow.
  const live = plan !== null && LIVE.includes(plan.state);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!live) return;
    return whileVisible(() => { void reload(); }, settings.sessionPollMs);
  }, [live, reload]);
  if (!plan) return null;

  const decide = async (verb: 'approve' | 'reject' | 'cancel') => {
    setBusy(true); setError(null);
    try { await api(`/api/plans/${plan.id}/${verb}`, { method: 'POST' }); await reload(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Panel label="Plan" title={<span className="inline-flex items-center gap-2"><ClipboardList aria-hidden className="size-4" />Plan</span>} action={<span className="text-meta text-muted">{SAYS[plan.state]}</span>}>
      <div className="space-y-3 p-4 text-body">
        {plan.reason && <Bidi as="p" className="text-bad">{plan.reason}</Bidi>}
        {plan.spec && (
          <>
            <Bidi as="p" className="font-medium text-ink">{plan.spec.goal}</Bidi>
            <ol className="space-y-2">
              {plan.spec.steps.map((s, i) => {
                const run = plan.steps[i];
                return (
                  <li key={i} className="space-y-0.5">
                    <Bidi as="p" className="text-ink">{i + 1}. {s.title}{run ? ` (${run.status}${run.tries > 1 ? `, ${run.tries} tries` : ''})` : ''}</Bidi>
                    {s.files.length > 0 && <Bidi as="p" className="text-meta text-muted">{s.files.join(', ')}</Bidi>}
                    <Bidi as="p" className="text-meta text-muted">Check: {s.check}</Bidi>
                    {run?.evidence && <Bidi as="p" className="line-clamp-4 text-meta text-bad">{run.evidence}</Bidi>}
                    {run?.sessionIds.map((id, n) => <button key={id} type="button" className="me-3 text-meta text-live hover:underline" onClick={() => onOpen(id)}>Open try {n + 1}</button>)}
                  </li>
                );
              })}
            </ol>
            {plan.spec.checks.length > 0 && <Bidi as="p" className="text-meta text-muted">Checks: {plan.spec.checks.join('; ')}</Bidi>}
          </>
        )}
        {plan.state === 'awaiting-approval' && (
          <div className="flex gap-2">
            <Button tone="safe" busy={busy} onClick={() => void decide('approve')}>Approve and run</Button>
            <Button busy={busy} onClick={() => void decide('reject')}>Reject</Button>
          </div>
        )}
        {LIVE.includes(plan.state) && <Button busy={busy} onClick={() => void decide('cancel')}>Cancel plan</Button>}
        {error && <p className="text-meta text-bad">{error}</p>}
      </div>
    </Panel>
  );
}
