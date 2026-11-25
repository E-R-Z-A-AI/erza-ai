import { useCallback, useEffect, useState } from 'react';
import type { ExportSummary } from '../../../../../contracts/workflows.ts';
import { ApiError, api } from '../../../shared/api.ts';

export type SummaryState = { summary: ExportSummary | null; refused: string | null; error: string | null };

// A body makes the read a preview over POST: the same answer the export would give, written nowhere.
export function useExportSummary(path: string | null, body?: object): SummaryState & { reload: () => void } {
  const [state, setState] = useState<SummaryState>({ summary: null, refused: null, error: null });
  const [tick, setTick] = useState(0);
  const key = JSON.stringify(body ?? null);
  useEffect(() => {
    if (!path) { setState({ summary: null, refused: null, error: null }); return; }
    let live = true;
    api<{ summary: ExportSummary | null; refused?: string | null }>(path, body ? { method: 'POST', body } : {}).then(
      (d) => { if (live) setState({ summary: d.summary, refused: d.refused ?? null, error: null }); },
      (e: Error) => { if (live) setState(e instanceof ApiError && e.code === 'export-refused' ? { summary: null, refused: e.message, error: null } : { summary: null, refused: null, error: e.message }); },
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, key, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}
