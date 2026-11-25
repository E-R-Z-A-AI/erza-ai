import type { ProjectCardResponse } from '../../../../contracts/api.ts';
import { plural } from '../../shared/format.ts';
import { Bidi } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'never');

// What ERZA tells agents and Ask ERZA about this project, with what it was built from and when.
export function ProjectCardPanel({ projectId }: { projectId: string }) {
  const card = useResource<ProjectCardResponse>(`/api/projects/${projectId}/card`).data?.card;
  if (!card) return null;
  const broken = card.links.filter((l) => l.broken);
  const live = card.live;
  return (
    <section aria-label="What agents are told about this project" className="space-y-2 surface rounded-panel px-4 py-3 text-body">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-heading font-semibold">What agents are told about this project</h2>
        <span data-volatile className="min-w-0 grow text-end text-meta text-faint">Built {day(card.stamp.builtAt)} from {card.stamp.head ? `commit ${card.stamp.head.slice(0, 7)}` : 'the folder'}{card.stamp.indexedAt ? `, index of ${day(card.stamp.indexedAt)}` : ''}</span>
      </header>
      {card.about && <p className="text-muted"><Bidi>{card.about}</Bidi> <span className="text-meta text-faint">({card.fields.about?.source}, written by a person)</span></p>}
      {live && (
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-note text-muted">
          {live.branch && <span>Branch <Bidi className="text-ink">{live.branch}</Bidi>{live.changedFiles ? `, ${plural(live.changedFiles, 'changed file')}` : ', clean'}</span>}
          <span>{plural(live.openItems, 'open item')}</span>
          <span>{plural(live.activeSessions, 'running chat')}</span>
          <span>{plural(live.pendingApprovals, 'approval')} waiting</span>
          {live.costUsd !== null && <span>Spent ${live.costUsd.toFixed(2)}</span>}
        </p>
      )}
      {broken.length > 0 && (
        <div className="text-note text-warn">
          Links to files that no longer exist: {broken.map((l) => `${l.target} (in ${l.from})`).join(', ')}. Agents are told the files win over notes like these.
        </div>
      )}
    </section>
  );
}
