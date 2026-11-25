import { useCallback, useEffect, useState } from 'react';
import type { TestCase, TestResult, WorkflowTestRunResponse, WorkflowTestsResponse } from '../../../../../contracts/workflow-tests.ts';
import { api } from '../../../shared/api.ts';

export function useTests(workflowId: string) {
  const path = `/api/workflows/${encodeURIComponent(workflowId)}/tests`;
  const [loaded, setLoaded] = useState<WorkflowTestsResponse | null>(null);
  const [results, setResults] = useState<Record<string, TestResult> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    let live = true;
    setLoaded(null); setResults(null);
    void api<WorkflowTestsResponse>(path).then((r) => { if (live) setLoaded(r); }).catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [path]);

  const save = useCallback(async (cases: TestCase[]): Promise<boolean> => {
    setError(null);
    try { setLoaded(await api<WorkflowTestsResponse>(path, { method: 'PUT', body: { cases } })); setResults(null); return true; } catch (e) { setError((e as Error).message); return false; }
  }, [path]);

  const run = useCallback(async () => {
    setError(null); setRunning(true);
    try {
      const r = await api<WorkflowTestRunResponse>(`${path}/run`, { method: 'POST' });
      setResults(Object.fromEntries(r.results.map((x) => [x.id, x])));
    } catch (e) { setError((e as Error).message); } finally { setRunning(false); }
  }, [path]);

  return { cases: loaded?.cases ?? null, max: loaded?.max ?? 0, results, error, running, save, run };
}
export type Tests = ReturnType<typeof useTests>;
