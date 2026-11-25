import type { WorkflowRemovalPreview } from '../../../../../contracts/workflows.ts';
import { HttpError } from '../../../shared/http.ts';
import type { Database } from '../../../shared/infrastructure/database/index.ts';
import type { WorkflowStore } from '../store.ts';
import { TERMINAL } from './port.ts';
import type { RunStore } from './run-store.ts';

const ENDED = TERMINAL.map((s) => `'${s}'`).join(', ');
const counts = async (db: Database, id: string): Promise<WorkflowRemovalPreview> => {
  const [row] = await db.query<{ runs: number | string; running: number | string }>(`SELECT count(*) AS runs, count(*) FILTER (WHERE state NOT IN (${ENDED})) AS running FROM run WHERE workflow_id = $1`, [id]);
  return { runs: Number(row?.runs ?? 0), running: Number(row?.running ?? 0) };
};

// Everything a workflow owns goes in one transaction; a workflow that calls it is left alone and reports it missing when it runs.
export class WorkflowRemoval {
  private readonly d: { workflows: WorkflowStore; runs: RunStore; removed: (workflowId: string) => void };

  constructor(deps: WorkflowRemoval['d']) { this.d = deps; }

  private async refuseSystem(id: string): Promise<void> {
    if ((await this.d.workflows.get(id)).workflow.scope.kind === 'system') throw new HttpError('ERZA runs this workflow itself, so it cannot be deleted.', 403, 'workflow-system');
  }

  async preview(id: string): Promise<WorkflowRemovalPreview> {
    await this.d.workflows.get(id);
    return counts(await this.d.runs.database(), id);
  }

  async remove(id: string): Promise<WorkflowRemovalPreview> {
    await this.refuseSystem(id);
    await this.d.runs.database();
    let gone: WorkflowRemovalPreview = { runs: 0, running: 0 };
    let runIds: string[] = [];
    await this.d.workflows.remove(id, async (tx) => {
      gone = await counts(tx, id);
      if (gone.running) throw new HttpError(`This workflow has ${gone.running === 1 ? 'a run' : `${gone.running} runs`} in progress. Cancel ${gone.running === 1 ? 'it' : 'them'} first, then delete the workflow.`, 409, 'workflow-running');
      runIds = (await tx.query<{ id: string }>('SELECT id FROM run WHERE workflow_id = $1', [id])).map((r) => r.id);
      await tx.run('DELETE FROM run_taint WHERE run_id IN (SELECT id FROM run WHERE workflow_id = $1)', [id]);
      await tx.run('DELETE FROM run WHERE workflow_id = $1', [id]);
      await tx.run('DELETE FROM approval_grant WHERE workflow_id = $1', [id]);
    });
    this.d.removed(id);
    if (runIds.length) this.d.runs.removed(runIds);
    return gone;
  }
}
