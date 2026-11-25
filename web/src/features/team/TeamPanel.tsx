import { GitBranch, Users } from 'lucide-react';
import { useEffect } from 'react';
import { isActiveSession, type TeamResponse } from '../../../../contracts/api.ts';
import { duration } from '../../shared/format.ts';
import { settings } from '../../shared/settings.ts';
import { sessionLook } from '../../shared/status.ts';
import { Bidi, Panel, StateCell } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { whileVisible } from '../../shared/visible.ts';

// The tasks a lead session handed out; renders nothing for a session that does not lead a team.
export function TeamPanel({ sessionId, isLead, onOpen }: { sessionId: string; isLead: boolean; onOpen: (id: string) => void }) {
  const { data, reload } = useResource<TeamResponse>(isLead ? `/api/sessions/${sessionId}/team` : null);
  const live = data?.tasks.some((t) => isActiveSession(t.status)) ?? isLead;
  useEffect(() => {
    if (!isLead || !live) return;
    return whileVisible(() => { void reload(); }, settings.sessionPollMs);
  }, [isLead, live, reload]);
  if (!isLead || !data) return null;
  const running = data.tasks.filter((t) => isActiveSession(t.status)).length;

  return (
    <Panel label="Team" title={<span className="inline-flex items-center gap-2"><Users aria-hidden className="size-4" />Team</span>}
      action={<span className="text-meta text-muted">{running} of {data.team.maxParallel} running · {data.tasks.length} of {data.team.budget} tasks</span>}>
      {data.tasks.length === 0
        ? <p className="p-4 text-body text-muted">The lead has not handed out a task yet. It may use: {data.team.allowedProfiles.join(', ')}.</p>
        : (
          <ul className="divide-y divide-rule">
            {data.tasks.map((t) => (
              <li key={t.id} className="space-y-1 px-4 py-3">
                <div className="flex items-start justify-between gap-2">
                  <button type="button" onClick={() => onOpen(t.sessionId)} className="min-w-0 text-start text-body font-medium text-ink hover:underline"><Bidi>{t.title}</Bidi></button>
                  <StateCell look={sessionLook(t.status)} size="sm" />
                </div>
                <div className="flex flex-wrap gap-x-2 text-meta text-muted">
                  <span>{t.profileId}{t.model ? ` · ${t.model}` : ''}</span><span aria-hidden>·</span>
                  <span>{duration(new Date(t.updatedAt).getTime() - new Date(t.createdAt).getTime())}</span>
                  {t.isolated && <><span aria-hidden>·</span><span className="inline-flex items-center gap-1"><GitBranch aria-hidden className="size-3" />own worktree</span></>}
                </div>
                {t.pendingApprovals > 0 && <div className="text-meta font-semibold text-warn">{t.pendingApprovals} waiting for you</div>}
                {t.failure && <Bidi as="p" className="line-clamp-2 text-meta text-bad">{t.failure}</Bidi>}
                {t.summary && <Bidi as="p" className="line-clamp-3 text-meta text-ink">{t.summary}</Bidi>}
                <div className="flex gap-3 text-meta">
                  <button type="button" className="text-live hover:underline" onClick={() => onOpen(t.sessionId)}>Open</button>
                  {t.isolated && !isActiveSession(t.status) && <button type="button" className="text-live hover:underline" onClick={() => onOpen(t.sessionId)}>Review changes</button>}
                </div>
              </li>
            ))}
          </ul>
        )}
    </Panel>
  );
}
