import type { RunItem, RunItemsResponse, WorkflowDefinition } from '../../contracts/workflows.ts';
import { localOwner, PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import type { RunState } from '../../server/src/features/workflows/engine/port.ts';
import { waitFor } from './app.ts';
import { projectFlow, type ProjectWorld } from './project-workflow.ts';

export const cel = (src: string) => ({ lang: 'cel' as const, src });
const keep = { schema: {}, reducer: 'last' as const };

// An item that waits for the person: approved it finishes, rejected it fails.
export function askKid(w: ProjectWorld): WorkflowDefinition {
  const d = projectFlow(w.projectId, [{ id: 'ask', type: 'human.approval', config: { message: 'Go on?' } }, { id: 'boom', type: 'data.set', config: { key: 'out', value: cel('int("not a number")') } }]);
  return { ...d, state: { out: keep }, edges: [d.edges[0], { from: 'ask', fromPort: 'approved', to: 'end', toPort: 'in' }, { from: 'ask', fromPort: 'rejected', to: 'boom', toPort: 'in' }, { from: 'boom', fromPort: 'next', to: 'end', toPort: 'in' }] };
}

// A project loop: board.ready picks the first wave, flow.map runs each card as an item.
export function rollingLoop(w: ProjectWorld, kid: string, o: { first?: number; concurrency: number; refill?: Record<string, unknown> | null; items?: string }): WorkflowDefinition {
  const map = { items: cel(o.items ?? 'state.wave'), workflowId: kid, card: cel(o.items ? 'item' : 'item.cardId'), ...(o.items ? {} : { label: cel('item.label') }), output: 'results', errors: 'failed', onItemError: 'collect-errors', concurrency: o.concurrency, itemsKey: 'items', ...(o.refill === null ? {} : { refill: { from: 'board.ready', config: { undeclared: 'parallel', ...o.refill } } }) };
  const d = projectFlow(w.projectId, [...(o.items ? [] : [{ id: 'wave', type: 'board.ready', config: { undeclared: 'parallel', ...(o.first ? { max: o.first } : {}), output: 'wave' } }]), { id: 'fan', type: 'flow.map', config: map }]);
  return { ...d, settings: { ...d.settings, singleRun: true }, state: { ...d.state, failed: keep, items: keep } };
}

export async function startRun(w: ProjectWorld, workflowId: string): Promise<string> {
  const r = await w.app.json<{ runId: string }>(`/api/workflows/${workflowId}/runs`, { method: 'POST', body: { input: {} } });
  if (r.status !== 201) throw new Error(`Not started: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.runId;
}

// The items' open approvals by card: the child run and its question.
export async function openAsks(w: ProjectWorld, rootId: string): Promise<Map<string, { runId: string; ask: string }>> {
  const out = new Map<string, { runId: string; ask: string }>();
  for (const kid of await w.app.services.workflowRuns.runs.childrenOf(rootId)) {
    const row = await w.app.services.workflowRuns.runs.get(kid.id);
    const ask = (await w.app.json<{ run: RunState }>(`/api/workflow-runs/${kid.id}`)).body.run.openInterrupts[0];
    if (row?.item?.cardId && ask && row.status !== 'finished' && row.status !== 'failed' && row.status !== 'cancelled') out.set(row.item.cardId, { runId: kid.id, ask: ask.id });
  }
  return out;
}

export const waitAsk = (w: ProjectWorld, rootId: string, cardId: string) => waitFor(async () => (await openAsks(w, rootId)).get(cardId), 20_000);

export async function answer(w: ProjectWorld, rootId: string, cardId: string, choice: 'approve' | 'reject'): Promise<void> {
  const a = await waitAsk(w, rootId, cardId);
  await w.app.services.workflowRuns.service.answer(a.runId, PERSONAL_SCOPE, a.ask, choice, undefined, localOwner());
}

export const itemsOf = async (w: ProjectWorld, runId: string): Promise<RunItem[]> => (await w.app.json<RunItemsResponse>(`/api/workflow-runs/${runId}/items?node=fan`)).body.items;

export const ended = (w: ProjectWorld, runId: string) => waitFor(async () => {
  const run = (await w.app.json<{ run: RunState }>(`/api/workflow-runs/${runId}`)).body.run;
  return run.status === 'finished' || run.status === 'failed' ? run : null;
}, 30_000);
