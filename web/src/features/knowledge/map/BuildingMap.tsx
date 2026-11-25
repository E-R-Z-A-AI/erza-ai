import { useEffect, useState } from 'react';
import type { KnowledgeMapProgress } from '../../../../../contracts/api.ts';
import { api } from '../../../shared/api.ts';
import { plural } from '../../../shared/format.ts';
import { settings } from '../../../shared/settings.ts';
import { whileVisible } from '../../../shared/visible.ts';

export function BuildingMap({ projectId }: { projectId: string }) {
  const [now, setNow] = useState<KnowledgeMapProgress['indexing']>(null);
  useEffect(() => whileVisible(() => { api<KnowledgeMapProgress>(`/api/projects/${projectId}/knowledge/map/progress`).then((r) => setNow(r.indexing), () => undefined); }, settings.mapProgressPollMs), [projectId]);
  return (
    <div role="status" className="space-y-2 px-4 py-3 text-body text-muted">
      <p>{now ? `Reading the project's files: ${now.done} of ${plural(now.total, 'file')}.` : 'Reading the index and building the map…'}</p>
      {now && now.total > 0 && <progress aria-label="Files read" max={now.total} value={now.done} className="block h-1.5 w-full max-w-sm" />}
    </div>
  );
}
