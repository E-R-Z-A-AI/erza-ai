import { CheckCircle2, FlaskConical, XCircle } from 'lucide-react';
import { useState } from 'react';
import type { AgentProbeResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { duration } from '../../shared/format.ts';
import { Bidi, Button, StateText } from '../../shared/ui.tsx';
import { WORDS } from '../../shared/words.ts';

export type ProbeBody = { providerId: string; model: string } | { baseUrl: string; protocol: string; model: string };

// One tool-call request to the model, before anything relies on it; the answer is written out, never only coloured.
export function ToolTest({ body, note, result, onResult }: { body: ProbeBody | null; note: string; result: AgentProbeResponse | null; onResult: (r: AgentProbeResponse | null) => void }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (!body) return;
    setBusy(true);
    try { onResult(await api<AgentProbeResponse>('/api/agents/probe', { method: 'POST', body })); } catch (e) { onResult({ ok: false, detail: (e as Error).message, ms: 0 }); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <Button icon={FlaskConical} busy={busy} disabled={!body} onClick={() => void run()}>{result ? WORDS.testAgain : WORDS.test}</Button>
        {busy && <span role="status" className="text-note text-muted">Asking the model to call one tool. A model that is not loaded yet can take a minute.</span>}
        {result && !busy && (
          <span role="status" className="flex min-w-0 flex-1 items-baseline gap-2 text-note">
            <StateText look={result.ok ? { label: 'Calls tools', tone: 'ok', icon: CheckCircle2 } : { label: 'Did not pass', tone: 'bad', icon: XCircle }} />
            <Bidi className="min-w-0 text-muted">{result.detail}{result.ms ? ` (${duration(result.ms)})` : ''}</Bidi>
          </span>
        )}
      </div>
      {!result && !busy && <p className="text-note text-muted">{note}</p>}
    </div>
  );
}
