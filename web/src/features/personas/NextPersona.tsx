import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import type { SessionRecord } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Bidi, Button, Notice } from '../../shared/ui.tsx';
import { usePersonas } from './usePersonas.ts';

// A finished session of a persona that hands its work on: one click starts the next persona with this conversation carried.
export function NextPersona({ record, onOpen }: { record: SessionRecord; onOpen: (id: string) => void }) {
  const personas = usePersonas().personas ?? [];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = personas.find((p) => p.id === personas.find((x) => x.id === record.persona?.id)?.next);
  if (!next || record.status !== 'completed' || record.handoffTo) return null;
  const hand = async () => {
    setBusy(true); setError(null);
    try { onOpen((await api<{ session: SessionRecord }>(`/api/sessions/${record.id}/handoff`, { method: 'POST', body: { personaId: next.id } })).session.id); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-2 rounded-panel bg-bubble px-4 py-3">
      <p className="text-body text-muted"><Bidi className="font-medium text-ink">{record.persona!.name}</Bidi> hands its work to <Bidi className="font-medium text-ink">{next.name}</Bidi>. The new chat reads everything this one did.</p>
      {error && <Notice tone="bad" title="It did not start">{error}</Notice>}
      <Button tone="primary" icon={ArrowRight} busy={busy} onClick={() => void hand()}>Hand to {next.name}</Button>
    </div>
  );
}
