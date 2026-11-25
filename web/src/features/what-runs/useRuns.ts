import { useState } from 'react';
import type { RunsResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { useResource } from '../../shared/useResource.ts';

export function useRuns(projectId: string) {
  const runs = useResource<RunsResponse>(`/api/projects/${projectId}/runs`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (path: string, method: string, body?: unknown) => {
    setBusy(true); setError(null);
    try { runs.replace(await api<RunsResponse>(`/api/projects/${projectId}/runs/${path}`, { method, ...(body ? { body } : {}) })); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  return {
    data: runs.data, error: error ?? runs.error, busy, reload: runs.reload,
    accept: () => send('accept', 'POST'),
    setStudy: (on: boolean) => send('study', 'PUT', { on }),
  };
}

export type Runs = ReturnType<typeof useRuns>;
