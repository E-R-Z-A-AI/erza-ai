import { useEffect, useState } from 'react';
import type { EscalationSignal, RoutingDecideResponse, SessionCreatedResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Notice } from '../../shared/ui.tsx';
import { shortCost } from './PickLine.tsx';

// One click: the next tier above the last try, shown with its estimate, started as a handoff that keeps the conversation.
export function RetryStronger({ sessionId, signal, onStarted }: { sessionId: string; signal?: EscalationSignal; onStarted: (id: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tier, setTier] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setText(null);
    api<RoutingDecideResponse>('/api/routing/escalate', { method: 'POST', body: { sessionId, preview: true, ...(signal ? { signal } : {}) } })
      .then((r) => { if (live && r.decision.chosen && !r.decision.needsPerson?.startsWith('no-')) { setTier(r.decision.tierLabel); setText(`Retry on ${r.decision.tierLabel} (${shortCost(r.decision)})`); } })
      .catch(() => {});
    return () => { live = false; };
  }, [sessionId, signal]);
  if (!text) return null;
  const go = async () => {
    setBusy(true); setError(null);
    try {
      const { decision } = await api<RoutingDecideResponse>('/api/routing/escalate', { method: 'POST', body: { sessionId, ...(signal ? { signal } : {}) } });
      if (!decision.chosen) throw new Error(decision.reason);
      const r = await api<SessionCreatedResponse>(`/api/sessions/${sessionId}/handoff`, { method: 'POST', body: { profileId: decision.chosen.profileId, decisionId: decision.id, ...(decision.effort ? { profile: decision.effort } : {}) } });
      onStarted(r.session.id);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-1">
      <Button busy={busy} onClick={() => void go()} aria-label={`Retry on ${tier}`}>{text}</Button>
      {error && <Notice tone="bad" title="Not retried">{error}</Notice>}
    </div>
  );
}
