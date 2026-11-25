import { useState } from 'react';
import type { TaskEditResult } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';

// One write to a task's files; the kit's own check of the contracts comes back with it.
export function useTaskWrite(projectId: string, ref: string, onSaved: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [check, setCheck] = useState<TaskEditResult['check']>(null);
  const [saved, setSaved] = useState(false);
  const save = async (path: '' | '/instructions', method: 'PATCH' | 'PUT', body: unknown): Promise<boolean> => {
    setBusy(true); setError(null); setCheck(null); setSaved(false);
    try {
      const r = await api<TaskEditResult>(`/api/projects/${projectId}/tasks/${ref}${path}`, { method, body });
      setCheck(r.check); setSaved(true); onSaved();
      return true;
    } catch (e) { setError((e as Error).message); return false; }
    finally { setBusy(false); }
  };
  // An invalid list answers nothing here; the save that follows reports why.
  const protectedAmong = (writes: string[]): Promise<string[]> =>
    api<{ protectedPaths: string[] }>(`/api/projects/${projectId}/tasks/${ref}/writes-check`, { method: 'POST', body: { writes } }).then((r) => r.protectedPaths, () => []);
  return { busy, error, check, saved, save, protectedAmong };
}

export type TaskWrite = ReturnType<typeof useTaskWrite>;
