import { Play } from 'lucide-react';
import { useState } from 'react';
import type { ProjectWorkflowsResponse } from '../../../../../contracts/workflows.ts';
import { api } from '../../../shared/api.ts';
import { Button, Notice } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';

// A card's own start through a workflow linked to its project; the server's card admission still decides.
export function CardWorkflowStart({ projectId, cardId, onStarted }: { projectId: string; cardId: string; onStarted: () => void }) {
  const list = useResource<ProjectWorkflowsResponse>(`/api/projects/${encodeURIComponent(projectId)}/workflows`);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState<string | null>(null);
  if (!list.data?.workflows.length) return null;
  const start = async (id: string, name: string) => {
    setBusy(id); setError(null);
    try { await api(`/api/workflows/${encodeURIComponent(id)}/runs`, { method: 'POST', body: { input: {}, projectId, cardId } }); setStarted(name); onStarted(); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {list.data.workflows.map((w) => <Button key={w.id} icon={Play} busy={busy === w.id} disabled={busy !== null || started !== null} onClick={() => void start(w.id, w.name)}>Start with {w.name}</Button>)}
      </div>
      {started && <p role="status" className="text-note text-muted">{started} started on this card.</p>}
      {error && <Notice tone="bad" title="The workflow did not start">{error}</Notice>}
    </div>
  );
}
