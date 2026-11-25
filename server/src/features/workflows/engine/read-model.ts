import type { EngineEvent, RunId, RunState } from './port.ts';
import type { RunStore } from './run-store.ts';

// What an adapter reports about a run, read from ERZA's rows alone.
export async function readState(runs: RunStore, runId: RunId, tail = 200): Promise<RunState> {
  const run = await runs.get(runId);
  if (!run) throw new Error('No such run.');
  const steps = (await runs.stateSteps(runId, tail)).map(({ visit: _v, ...s }) => s);
  const totals = await runs.stepTotals(runId);
  const vars = run.vars as { values?: Record<string, unknown> };
  const open = await runs.interruptsOf(runId, 'open');
  return {
    id: run.id, workflowId: run.workflowId, versionId: run.versionId, adapter: run.adapter, status: run.status, input: run.input, output: run.output, failure: run.failure,
    values: vars.values ?? {}, openInterrupts: open.filter((i) => !i.interrupt.waits).map((i) => ({ ...i.interrupt, nodeId: i.nodeId })), steps, costUsd: totals.costUsd, unpricedSteps: totals.unpriced, stepsTotal: totals.count,
    lastSeq: run.lastSeq, startedAt: run.startedAt, finishedAt: run.finishedAt,
  };
}

export async function* readEvents(runs: RunStore, runId: RunId, fromSeq: number, page: number): AsyncIterable<EngineEvent> {
  for (let from = fromSeq; ;) {
    const rows = await runs.events(runId, from, page);
    yield* rows;
    if (rows.length < page) return;
    from = rows[rows.length - 1].seq;
  }
}
