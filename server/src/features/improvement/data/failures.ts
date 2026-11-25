import type { Database } from '../../../shared/infrastructure/database/index.ts';
import type { Scope } from '../../access/index.ts';

export interface StepFailures { nodeId: string; runs: string[]; error: string; projectId: string | null }

// Steps of one workflow that failed in at least `min` of its latest `recent` runs, most often first.
export async function failingSteps(db: Database, workflowId: string, scope: Scope, recent: number, min: number): Promise<StepFailures[]> {
  const rows = await db.query<{ node_id: string; run_id: string; error: string | null; project_id: string | null; started_at: string }>(
    `SELECT s.node_id, s.run_id, s.error, r.project_id, r.started_at FROM run_step s
     JOIN (SELECT id FROM run WHERE workflow_id = $1 AND scope_kind = $2 AND scope_id = $3 ORDER BY started_at DESC LIMIT $4) latest ON latest.id = s.run_id
     JOIN run r ON r.id = s.run_id WHERE r.state = 'failed' AND s.state = 'failed' ORDER BY r.started_at DESC`,
    [workflowId, scope.kind, scope.id, recent]);
  const by = new Map<string, StepFailures>();
  for (const r of rows) {
    const f = by.get(r.node_id) ?? { nodeId: r.node_id, runs: [], error: r.error ?? '', projectId: r.project_id };
    if (!f.runs.includes(r.run_id)) f.runs.push(r.run_id);
    by.set(r.node_id, f);
  }
  return [...by.values()].filter((f) => f.runs.length >= min).sort((a, b) => b.runs.length - a.runs.length);
}
