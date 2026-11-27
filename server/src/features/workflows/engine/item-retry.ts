import type { Audit } from '../../../shared/audit.ts';
import { HttpError } from '../../../shared/http.ts';
import type { Scope } from '../../access/index.ts';
import type { MapHeld } from '../nodes/flow/map/step.ts';
import type { DynamicBindings } from './dynamic-port.ts';
import type { Vars } from './graph.ts';
import { RETRYABLE } from './map-store.ts';
import { TERMINAL } from './port.ts';
import type { RunStore } from './run-store.ts';

export interface ItemRetryDeps { runs: RunStore; dynamic: Pick<DynamicBindings, 'startChild' | 'budgetLeft'>; childEnded(runId: string): Promise<void>; nudge(runId: string): Promise<void>; cancel(runId: string, scope: Scope, reason: string): Promise<void>; audit: Audit }

const NO_BUDGET = 'Not started again: the run with the runs below it has used its budget.';

// Starts one failed, blocked or cancelled item of a waiting map again, as a new child run with the item's own input and card.
export function itemRetry(d: ItemRetryDeps) {
  return async (runId: string, nodeId: string, idx: number, scope: Scope): Promise<{ runId: string; attempts: number }> => {
    const run = await d.runs.inScope(runId, scope);
    if (TERMINAL.includes(run.status)) throw new HttpError('This run has ended, so its items cannot start again.', 409);
    const key = await d.runs.maps.latestKey(runId, nodeId);
    const row = key ? (await d.runs.maps.rows(runId, key, idx - 1, 1))[0] : undefined;
    if (!key || !row || row.idx !== idx) throw new HttpError('No such item in this step of the run.', 404);
    if (!RETRYABLE.includes(row.state)) throw new HttpError('Only a failed, blocked or cancelled item starts again.', 409);
    if (!(await d.runs.maps.claim(runId, key, idx, row.state))) throw new HttpError('This loop has ended or the item changed meanwhile, so it does not start again.', 409);
    const where = { ...(run.projectId ? { projectId: run.projectId } : {}) };
    const giveBack = async (spent = false) => { await d.runs.maps.unclaim(runId, key, idx, row, spent); await d.nudge(runId); };
    let child: string;
    let attempts: number;
    try {
      const parked = Object.values(((await d.runs.get(runId))?.vars as Vars | undefined)?.parked ?? {}).find((p) => p.node === nodeId && (p.state as MapHeld | undefined)?.key === key);
      const held = parked?.state as MapHeld | undefined;
      if (!held) throw new HttpError('This loop has moved on, so its items cannot start again.', 409);
      if (d.dynamic.budgetLeft && (await d.dynamic.budgetLeft(runId, nodeId, run.projectId)) <= 0) throw new HttpError(NO_BUDGET, 409, 'budget');
      const [input] = await d.runs.maps.inputs(runId, key, idx, 1);
      attempts = row.attempts + 1;
      // The retry shares the first attempt's copy and branch, so its commits are carried on and no second copy is made.
      const root = row.child ? ((await d.runs.get(row.child))?.item?.rootRunId ?? row.child) : undefined;
      child = await d.dynamic.startChild({
        workflowId: held.workflowId, input: input as Record<string, unknown>, from: 'node', key: `map:${key}:${idx}:try:${attempts}`,
        parent: { id: runId, scope: run.scope, runAs: run.runAs, projectId: run.projectId, nodeId },
        item: { index: idx, label: row.label, parallel: held.concurrency > 1, ...row.facts, ...(root ? { rootRunId: root } : {}) },
      });
    } catch (e) {
      await giveBack();
      d.audit({ actor: 'person', area: 'workflows', action: 'item retry refused', ...where, detail: `run ${runId}, step ${nodeId}, item ${idx}`, outcome: 'refused' });
      throw e;
    }
    // A started run that cannot be tied to its item is stopped, so nothing runs outside the map.
    try { await d.runs.maps.restarted(runId, key, idx, child); } catch (e) {
      await d.cancel(child, run.scope, 'Its item could not be started again.').catch(() => {});
      await giveBack(true);
      d.audit({ actor: 'person', area: 'workflows', action: 'item retry undone', ...where, detail: `run ${runId}, step ${nodeId}, item ${idx}: run ${child} cancelled`, outcome: 'failed' });
      throw e;
    }
    d.audit({ actor: 'person', area: 'workflows', action: 'item retried', ...where, detail: `run ${runId}, step ${nodeId}, item ${idx}: run ${child}, attempt ${attempts}`, outcome: 'started' });
    // A child that already ended wakes the map now; if this fails, the sweep wakes it.
    try { const started = await d.runs.get(child); if (started && TERMINAL.includes(started.status)) await d.childEnded(child); } catch { /* the sweep picks it up */ }
    return { runId: child, attempts };
  };
}
