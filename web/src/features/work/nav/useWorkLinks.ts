import type { EpicsResponse } from '../../../../../contracts/agile.ts';
import type { BoardCardRow } from '../../../../../contracts/board.ts';
import { useLiveRefresh } from '../../../shared/live.ts';
import { useResource } from '../../../shared/useResource.ts';
import { epicsPath } from '../agileApi.ts';
import { useRounds } from '../rounds/index.ts';

export interface WorkLinks {
  projectId: string;
  job: (c: Pick<BoardCardRow, 'parentId'>) => { id: string; title: string } | null;
  round: (c: Pick<BoardCardRow, 'id'>) => { id: string; name: string } | null;
}

export function useWorkLinks(projectId: string): WorkLinks & { running: ReturnType<typeof useRounds>['running'] } {
  const epics = useResource<EpicsResponse>(epicsPath(projectId));
  useLiveRefresh(['board-changed'], () => { void epics.reload(); });
  const rounds = useRounds(projectId);
  const jobs = new Map((epics.data?.epics ?? []).map((e) => [e.epicId, e.title]));
  const open = rounds.items.filter((i) => i.state !== 'closed');
  return {
    projectId, running: rounds.running,
    job: (c) => (c.parentId && jobs.has(c.parentId) ? { id: c.parentId, title: jobs.get(c.parentId)! } : null),
    round: (c) => { const r = open.find((i) => i.cardIds.includes(c.id)); return r ? { id: r.id, name: r.name } : null; },
  };
}
