import { useEffect, useState } from 'react';
import type { WorkflowVersion } from '../../../../../contracts/workflows.ts';
import { api } from '../../../shared/api.ts';
import type { RunDetail } from '../runView.ts';

export const MAP_TYPE = 'flow.map';

// The loop steps of the version a run started from; the items route is asked per step.
export function useMapNodes(workflowId: string, runId: string | null): string[] {
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    setIds([]);
    if (!runId) return;
    let stop = false;
    void (async () => {
      const { run } = await api<{ run: RunDetail }>(`/api/workflow-runs/${encodeURIComponent(runId)}`);
      const { version } = await api<{ version: WorkflowVersion }>(`/api/workflows/${encodeURIComponent(workflowId)}/versions/${encodeURIComponent(run.versionId)}`);
      if (!stop) setIds(version.definition.nodes.filter((n) => n.type === MAP_TYPE).map((n) => n.id));
    })().catch(() => undefined);
    return () => { stop = true; };
  }, [workflowId, runId]);
  return ids;
}
