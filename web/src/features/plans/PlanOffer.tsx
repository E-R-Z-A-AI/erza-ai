import { useState } from 'react';
import type { PlanResponse, PlanSuggestion } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button } from '../../shared/ui.tsx';

// Auto's suggestion to plan first; nothing starts until the person accepts it.
export function PlanOffer({ projectId, prompt, suggestion, onStarted }: { projectId: string; prompt: string; suggestion: PlanSuggestion; onStarted: (planId: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const accept = async () => {
    setBusy(true); setError(null);
    try { onStarted((await api<PlanResponse>(`/api/projects/${projectId}/plans`, { method: 'POST', body: { prompt } })).plan!.id); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-muted">
      <span>Plan first? {suggestion.reason}.</span>
      <Button size="md" busy={busy} onClick={() => void accept()}>Plan first</Button>
      {error && <span className="text-bad">{error}</span>}
    </div>
  );
}
