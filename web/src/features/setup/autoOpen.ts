import { useEffect } from 'react';
import type { SetupStateResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';

const LEGACY_SKIP = 'acc-first-run-skipped';
export const SETUP_HASH = '#/setup';

// Setup opens by itself only on a launch with no address of its own; a link to a screen is always followed.
const atLaunch = () => /^#?\/?$/.test(window.location.hash);

export function useSetupAutoOpen(): void {
  useEffect(() => {
    let skipped = false;
    try { skipped = localStorage.getItem(LEGACY_SKIP) === '1'; if (skipped) localStorage.removeItem(LEGACY_SKIP); } catch { /* private mode: no old flag to read */ }
    void api<SetupStateResponse>('/api/setup?only=state').then(async (r) => {
      // The old first-run screen's "Skip setup", read once.
      if (skipped) { if (!r.state.finishedAt) await api('/api/setup', { method: 'PUT', body: { finishedAt: new Date().toISOString() } }); return; }
      if (r.autoOpen && atLaunch()) window.location.replace(SETUP_HASH);
    }).catch(() => undefined);
  }, []);
}
