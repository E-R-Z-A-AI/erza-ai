import { Layers } from 'lucide-react';
import type { OverlapsResponse } from '../../../../contracts/api.ts';
import { Bay, Bidi, EmptyState, Notice, PathText } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { MergePanel } from './MergePanel.tsx';

const SCOPE: Record<string, string> = { user: 'Yours', plugin: 'From a plugin', project: 'In a repository' };
const REASON = { 'same-name': 'Same name, different text', similar: 'Similar name and description' };

export function OverlapList() {
  const { data, error } = useResource<OverlapsResponse>('/api/catalog/overlaps');
  if (error) return <Notice tone="bad" title="Overlaps">{error}</Notice>;
  if (!data) return <div className="text-body text-muted" role="status">Comparing skills…</div>;
  return (
    <div className="space-y-3">
      <p className="text-note text-faint">Exact copies are shown once in Skills and are not listed here. Merging is offered only for skills you can edit that do the same job. This app never deletes or moves a skill.</p>
      {data.truncated && <Notice tone="neutral" title="Only the largest groups are shown">Tidy these first, then come back for the rest.</Notice>}
      {data.groups.length === 0
        ? <EmptyState icon={Layers} title="No overlapping skills were found." />
        : (
          <Bay title="Versions and overlaps" count={data.groups.length}>
            {data.groups.map((g) => (
              <div key={g.skills.map((s) => s.id).join()} className="space-y-3 px-4 py-3">
                <div className="text-body font-medium">{REASON[g.reason]}: {g.skills.length} skills. <span className="font-normal text-muted">{g.mergeable ? 'They do the same job; keep one and disable the others, or merge them.' : 'Versions of one skill; no merge is suggested. Turn on the one you want.'}</span></div>
                <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {g.skills.map((s) => (
                    <li key={s.id} className="min-w-0 space-y-0.5 rounded-box border border-rule bg-sunk px-3 py-2">
                      <Bidi className="font-medium">{s.name}</Bidi>
                      <div className="text-meta text-faint">{SCOPE[s.scope] ?? s.scope} · <Bidi>{s.collection}</Bidi></div>
                      <PathText path={s.path} />
                    </li>
                  ))}
                </ul>
                {g.mergeable && <MergePanel group={g} />}
              </div>
            ))}
          </Bay>
        )}
    </div>
  );
}
