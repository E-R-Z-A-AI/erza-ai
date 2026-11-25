import { useState } from 'react';
import type { MemoryResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Bidi, Button, Dialog } from '../../shared/ui.tsx';

// The chat model that drafts skills runs online and may not read finished sessions until the Memory consent is given.
export function ReaderBlocked({ model, host, onAllowed }: { model: string; host: string; onAllowed: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const allow = async () => {
    setBusy(true); setError(null);
    try { await api<MemoryResponse>('/api/memory/cloud-proposals', { method: 'PUT', body: { on: true } }); setConfirming(false); onAllowed(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-faint">
      <span title={model}>This chat isn't saved to Memory: your chat model runs online (<Bidi>{host}</Bidi>).</span>
      <Button tone="quiet" className="h-7 px-2 text-meta" onClick={() => setConfirming(true)}>Allow</Button>
      <Button tone="quiet" className="h-7 px-2 text-meta" onClick={() => { window.location.hash = '/models'; }}>Use a local model</Button>
      <Dialog open={confirming} title="Let the online model read finished chats?" onClose={() => setConfirming(false)}
        actions={<><Button tone="quiet" onClick={() => setConfirming(false)}>Cancel</Button><Button tone="safe" busy={busy} onClick={() => void allow()}>Allow</Button></>}>
        <p>The model <Bidi>{model}</Bidi> at <Bidi>{host}</Bidi> will read each finished chat (your request and the reply, secrets removed). You can turn this off in Memory.</p>
        {error && <p role="alert" className="text-bad">{error}</p>}
      </Dialog>
    </div>
  );
}
