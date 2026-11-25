import { useState } from 'react';
import { toastError } from '../../shared/toast.tsx';

export function useSavedAction(reload: () => Promise<void>) {
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, f: () => Promise<unknown>, failed: string): Promise<boolean> => {
    setBusy(key);
    try { await f(); await reload(); return true; } catch (e) { toastError(failed, e); return false; } finally { setBusy(null); }
  };
  return { busy, run };
}
