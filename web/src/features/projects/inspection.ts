import { useEffect, useState } from 'react';
import type { ProjectInspection } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';

export type Inspection = { state: 'idle' | 'checking' } | { state: 'found'; found: ProjectInspection } | { state: 'refused'; reason: string };

export function useInspection(path: string): Inspection {
  const [result, setResult] = useState<Inspection>({ state: 'idle' });
  const clean = path.trim();
  useEffect(() => {
    if (!clean) { setResult({ state: 'idle' }); return; }
    setResult({ state: 'checking' });
    let live = true;
    const timer = setTimeout(() => {
      api<ProjectInspection>('/api/projects/inspect', { method: 'POST', body: { path: clean } })
        .then((found) => live && setResult({ state: 'found', found }))
        .catch((e: Error) => live && setResult({ state: 'refused', reason: e.message }));
    }, settings.searchDebounceMs);
    return () => { live = false; clearTimeout(timer); };
  }, [clean]);
  return result;
}
