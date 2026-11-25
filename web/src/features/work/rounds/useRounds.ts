import type { AgileSettings, Iteration, IterationsResponse } from '../../../../../contracts/iterations.ts';
import { useLiveRefresh } from '../../../shared/live.ts';
import { useResource } from '../../../shared/useResource.ts';
import { iterationsPath, settingsPath } from '../iterationsApi.ts';

export interface Rounds { loaded: boolean; on: boolean; items: Iteration[]; running: Iteration | null; reload: () => Promise<void> }

export function useRounds(projectId: string): Rounds {
  const settings = useResource<AgileSettings>(settingsPath(projectId));
  const on = settings.data?.iterations === true;
  const list = useResource<IterationsResponse>(on ? iterationsPath(projectId) : null);
  useLiveRefresh(['iteration-changed', 'board-changed'], () => { if (on) void list.reload(); });
  const items = on ? list.data?.iterations ?? [] : [];
  return {
    loaded: !!settings.data, on, items,
    running: items.find((i) => i.state === 'active' || i.state === 'ended') ?? null,
    reload: async () => { await settings.reload(); if (on) await list.reload(); },
  };
}
