import { Play } from 'lucide-react';
import { useState } from 'react';
import type { ProjectWorkflow, ProjectWorkflowsResponse } from '../../../../../contracts/workflows.ts';
import { api } from '../../../shared/api.ts';
import { Bidi, Button, Notice } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';
import { RunItems } from '../runs/items/RunItems.tsx';
import { useMapNodes } from './useMapNodes.ts';

function Row({ w, projectId, onStarted }: { w: ProjectWorkflow; projectId: string; onStarted: () => void }) {
  const [started, setStarted] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runId = started ?? w.openRunId;
  const nodes = useMapNodes(w.id, runId);
  const run = async () => {
    setBusy(true); setError(null);
    try { setStarted((await api<{ runId: string }>(`/api/workflows/${encodeURIComponent(w.id)}/runs`, { method: 'POST', body: { input: {}, projectId } })).runId); onStarted(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <li data-project-workflow={w.id} className="space-y-2 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Bidi className="min-w-0 flex-1 text-item font-medium break-words">{w.name}</Bidi>
        <Button tone="primary" icon={Play} busy={busy} disabled={runId !== null} onClick={() => void run()}>{runId ? 'Running' : 'Run workflow'}</Button>
      </div>
      {error && <Notice tone="bad" title="The workflow did not start">{error}</Notice>}
      {runId && nodes.map((id) => <RunItems key={id} runId={runId} nodeId={id} live />)}
    </li>
  );
}

// The project's own loops: published workflows linked to it. Nothing shows when none is.
export function ProjectWorkflows({ projectId }: { projectId: string }) {
  const list = useResource<ProjectWorkflowsResponse>(`/api/projects/${encodeURIComponent(projectId)}/workflows`);
  if (!list.data?.workflows.length) return null;
  return (
    <section aria-labelledby="pw-title" className="space-y-1 surface rounded-panel p-4">
      <h2 id="pw-title" className="text-heading font-semibold">Workflows</h2>
      <p className="text-note text-muted">Loops built for this project. One run goes over the whole project, and each item has its own row.</p>
      <ul className="divide-y divide-rule">{list.data.workflows.map((w) => <Row key={w.id} w={w} projectId={projectId} onStarted={() => void list.reload()} />)}</ul>
    </section>
  );
}
