import { ArrowRight, Network } from 'lucide-react';
import type { GraphMapOverview } from '../../../../contracts/graph-map.ts';
import { useResource } from '../../shared/useResource.ts';
import { Button } from '../../shared/ui.tsx';

// Personal's one line about the map: how many independent projects, the stacks they fall into, and the way in.
export function MapSummary({ onGo, top }: { onGo: (view: string) => void; top: number }) {
  const { data } = useResource<GraphMapOverview>('/api/graph/map');
  if (!data?.enabled) return null;
  const projects = data.counts.projects;
  if (!projects) return null;
  const stacks = data.groups.slice(0, top);
  return (
    <section aria-label="Map summary" className="flex flex-wrap items-center justify-between gap-3 rounded-panel surface px-4 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <Network aria-hidden className="size-5 shrink-0 text-muted" />
        <p className="min-w-0 text-body text-ink">
          <strong className="font-semibold">{projects} {projects === 1 ? 'project' : 'projects'}</strong>
          <span className="text-muted"> · {stacks.map((g) => `${g.family} (${g.cards.length})`).join(', ')}</span>
          {data.links.length > 0 && <span className="text-muted"> · {data.links.length} {data.links.length === 1 ? 'connection' : 'connections'}</span>}
        </p>
      </div>
      <Button tone="quiet" icon={ArrowRight} onClick={() => onGo('map')}>Open the map</Button>
    </section>
  );
}
