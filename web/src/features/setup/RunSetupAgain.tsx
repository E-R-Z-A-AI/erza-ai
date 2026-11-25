import { RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../shared/api.ts';
import { Button, Notice } from '../../shared/ui.tsx';
import { SETUP_HASH } from './autoOpen.ts';

// Removes nothing that was installed, stored or registered: it only starts the screens again from Welcome.
export function RunSetupAgain() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true); setError(null);
    try { await api('/api/setup/reset', { method: 'POST' }); window.location.hash = SETUP_HASH; } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-3.5">
      <Button icon={RotateCcw} busy={busy} onClick={() => void run()}>Run setup again</Button>
      <span className="text-note text-muted">Checks this computer and the agents again. Nothing installed, saved or registered is removed.</span>
      {error && <Notice tone="bad" title="Setup could not start again">{error}</Notice>}
    </div>
  );
}
