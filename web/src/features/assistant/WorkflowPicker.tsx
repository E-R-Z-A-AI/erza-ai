import { useEffect, useState } from 'react';
import type { WorkflowChatTarget, WorkflowChatTargetsResponse } from '../../../../contracts/workflows.ts';
import { api } from '../../shared/api.ts';

// A loop that starts a run is marked "Start". Hidden until a live workflow starts on chat; the person's choice only applies to the next question. projectId: only that project's.
export function WorkflowPicker({ value, onChange, projectId }: { value: string; onChange: (id: string, name?: string) => void; projectId?: string }) {
  const [targets, setTargets] = useState<WorkflowChatTarget[]>([]);
  useEffect(() => { void api<WorkflowChatTargetsResponse>(projectId ? `/api/workflow-chats?project=${encodeURIComponent(projectId)}` : '/api/workflow-chats').then((r) => setTargets(r.workflows)).catch(() => setTargets([])); }, [projectId]);
  if (!targets.length) return null;
  return (
    <label className="flex items-center gap-2 text-meta text-muted">
      <span>Send to a workflow</span>
      <select value={value} onChange={(e) => onChange(e.target.value, targets.find((t) => t.id === e.target.value)?.name)} className="h-8 max-w-60 rounded-box border border-field bg-paper px-2 text-note text-ink">
        <option value="">No workflow</option>
        {targets.map((t) => <option key={t.id} value={t.id}>{t.starts ? `Start: ${t.name}` : t.name}</option>)}
      </select>
    </label>
  );
}
