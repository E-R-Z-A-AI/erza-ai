import { ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { HeldLabelsResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Panel } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

const SENT: Record<string, string> = {
  secret: 'keys, tokens or passwords this chat saw',
  'private-file': 'what this chat read from protected files',
  personal: 'email addresses or phone numbers this chat saw',
  external: 'what a web tool returned',
};

export function DataLabelsPanel({ sessionId, refreshKey, unattended }: { sessionId: string; refreshKey: number; unattended: boolean }) {
  const { data, reload } = useResource<HeldLabelsResponse>(`/api/sessions/${sessionId}/data-labels`);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void reload(); }, [refreshKey, reload]);
  const held = data?.labels.filter((l) => l.label !== 'external') ?? [];
  if (!held.length) return null;
  const clear = async (label: string) => {
    if (!window.confirm(`Allow this chat to send ${SENT[label] ?? label} off this computer again? Web tools, remote MCP tools and web commands will no longer be stopped for it. This is logged.`)) return;
    setError(null);
    try { await api(`/api/sessions/${sessionId}/data-labels/${label}/clear`, { method: 'POST' }); await reload(); } catch (e) { setError((e as Error).message); }
  };
  return (
    <Panel label="Data seen" title={<span className="inline-flex items-center gap-2"><ShieldCheck aria-hidden className="size-4" />Data seen</span>}>
      <ul className="space-y-2 text-note">
        {held.map((l) => (
          <li key={l.label} className="flex flex-wrap items-center justify-between gap-2">
            <span><strong>{l.label}</strong> <span className="text-muted">from {l.source}</span></span>
            {!unattended && <Button tone="quiet" onClick={() => void clear(l.label)}>Allow sending again</Button>}
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="text-meta text-bad">{error}</p>}
    </Panel>
  );
}
