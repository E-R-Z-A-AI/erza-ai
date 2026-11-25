import { TERMINAL } from './port.ts';
import type { RunStore } from './run-store.ts';

const ENDED = TERMINAL.map((s) => `'${s}'`).join(', ');

// Whether a root run of this workflow in this project was going at any moment since the given time.
export async function rootRunSince(runs: Pick<RunStore, 'database'>, workflowId: string, projectId: string, since: Date): Promise<boolean> {
  const db = await runs.database();
  return (await db.query<{ id: string }>(`SELECT id FROM run WHERE workflow_id = $1 AND parent_run_id IS NULL AND project_id = $2 AND (state NOT IN (${ENDED}) OR finished_at >= $3) LIMIT 1`, [workflowId, projectId, since.toISOString()])).length > 0;
}

// The oldest root run of this workflow in this project that has not ended, or null.
export async function openRootRun(runs: Pick<RunStore, 'database'>, workflowId: string, projectId: string | null): Promise<string | null> {
  const db = await runs.database();
  const row = (await db.query<{ id: string }>(`SELECT id FROM run WHERE workflow_id = $1 AND parent_run_id IS NULL AND project_id IS NOT DISTINCT FROM $2 AND state NOT IN (${ENDED}) ORDER BY started_at, id LIMIT 1`, [workflowId, projectId]))[0];
  return row?.id ?? null;
}

// The run that has not ended working on this card, or null.
export async function openCardRun(runs: Pick<RunStore, 'database'>, cardId: string): Promise<string | null> {
  const db = await runs.database();
  const row = (await db.query<{ id: string }>(`SELECT id FROM run WHERE item->>'cardId' = $1 AND state NOT IN (${ENDED}) LIMIT 1`, [cardId]))[0];
  return row?.id ?? null;
}
