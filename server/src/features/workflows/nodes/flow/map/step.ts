import { WAITED_FOR_ANSWER } from '../../../../../../../contracts/workflows.ts';
import type { ItemFacts, MapItemStore, MapItemWrite } from '../../../engine/map-store.ts';
import { itemLabelOf, runItemOf } from '../../../engine/map-items.ts';
import { dynamicOf, type Expr } from '../../../engine/step-access.ts';
import { cfg, type NodeContext, type Outcome, type StepExecutor } from '../../../engine/steps.ts';
import { ENDED, parkFor } from '../../../engine/waits.ts';

const NO_BUDGET = 'Not started: the run with the runs below it has used its budget.';

interface Legacy { inputs: Record<string, unknown>[]; started: Record<string, string>; results: Record<string, unknown>; errors: Record<string, string> }
export interface MapHeld extends Partial<Legacy> { key: string; workflowId: string; concurrency: number; failFast: boolean; next?: number }

const legacyPending = (h: Legacy): string[] => Object.entries(h.started).filter(([i]) => !(i in h.results) && !(i in h.errors)).map(([, runId]) => runId);

export async function mapPendingOf(runs: { maps: MapItemStore }, runId: string, h: MapHeld): Promise<string[]> {
  if (h.inputs) return legacyPending(h as Legacy);
  return (await runs.maps.started(runId, h.key)).map((s) => s.child);
}

const legacyRows = (h: Legacy): MapItemWrite[] => h.inputs.map((input, i) => {
  const child = h.started[i];
  if (i in h.results) return { input, state: 'done', ...(child ? { child } : {}), result: h.results[i] };
  if (i in h.errors) return { input, state: 'failed', ...(child ? { child } : {}), error: h.errors[i] };
  return child ? { input, state: 'started', child } : { input };
});

function workflowIdOf(ctx: NodeContext, v: string | Expr): string {
  const id = typeof v === 'string' ? v : ctx.evaluate(v);
  if (typeof id !== 'string' || !id.trim()) throw new Error(`${ctx.node.id}: the workflow must be text naming a workflow.`);
  return id;
}

// The card an item works on and the files it may change, fixed when the list is read.
function factsOf(ctx: NodeContext, c: { card?: Expr; writes?: Expr }, vars: { item: unknown; index: number }): ItemFacts | null {
  const card = c.card ? ctx.evaluate(c.card, vars) : null;
  const writes = c.writes ? ctx.evaluate(c.writes, vars) : null;
  if (card !== null && card !== undefined && card !== '' && typeof card !== 'string') throw new Error(`${ctx.node.id}: card must be a card id.`);
  if (writes !== null && writes !== undefined && (!Array.isArray(writes) || writes.some((w) => typeof w !== 'string' || !w))) throw new Error(`${ctx.node.id}: writes must be a list of file paths.`);
  const facts = { ...(card ? { cardId: card } : {}), ...(writes?.length ? { writes: writes as string[] } : {}) };
  return Object.keys(facts).length ? facts : null;
}

async function runMap(ctx: NodeContext): Promise<Outcome> {
  const c = cfg<{ items: Expr; workflowId: string | Expr; input?: Record<string, Expr>; output: string; errors?: string; concurrency?: number; onItemError?: 'fail-fast' | 'collect-errors'; label?: Expr; itemsKey?: string; card?: Expr; writes?: Expr }>(ctx.node);
  const id = ctx.node.id;
  const d = dynamicOf(ctx);
  const runId = ctx.run.id;
  const parent = { id: runId, scope: ctx.run.scope, runAs: ctx.run.runAs, projectId: ctx.run.projectId, nodeId: ctx.node.id };
  let h = ctx.held as MapHeld | undefined;
  if (!h) {
    const list = ctx.evaluate(c.items);
    if (!Array.isArray(list)) throw new Error(`${id}: items must evaluate to a list.`);
    if (list.length > d.limits.mapMax) throw new Error(`${id}: the list has ${list.length} items; at most ${d.limits.mapMax} are allowed (ACC_WORKFLOW_MAP_MAX).`);
    h = {
      key: `${runId}:${id}:${ctx.vars.visits}`, workflowId: workflowIdOf(ctx, c.workflowId),
      concurrency: Math.min(c.concurrency ?? d.limits.mapConcurrency, d.limits.mapConcurrencyMax), failFast: (c.onItemError ?? 'fail-fast') === 'fail-fast',
    };
    await d.items.put(runId, h.key, list.map((item, index) => ({
      input: c.input ? Object.fromEntries(Object.entries(c.input).map(([k, e]) => [k, ctx.evaluate(e, { item, index })])) : { item, index },
      label: c.label ? itemLabelOf(ctx.evaluate(c.label, { item, index }), d.limits.itemLabelChars) : null,
      facts: factsOf(ctx, c, { item, index }),
    })));
  } else if (h.inputs) {
    await d.items.put(runId, h.key, legacyRows(h as Legacy));
    h = { key: h.key, workflowId: h.workflowId, concurrency: h.concurrency, failFast: h.failFast };
  }

  const held = h;
  const pending = async () => (await d.items.started(runId, held.key));
  const cancelPending = async (why: string) => { await Promise.all((await pending()).map((s) => d.cancelChild(s.child, ctx.run.scope, why).catch(() => {}))); };
  for (const { idx, child: childId } of await pending()) {
    const child = await d.child(childId);
    if (!child || !ENDED.includes(child.status)) continue;
    if (child.status === 'finished') { await d.items.settle(runId, h.key, idx, { result: child.output }); continue; }
    const error = child.failure ?? `The run ${child.status}.`;
    await d.items.settle(runId, h.key, idx, { error, cancelled: child.status === 'cancelled', blocked: error.includes(WAITED_FOR_ANSWER) });
    if (h.failFast) {
      await cancelPending(`Item ${idx} of ${id} failed.`);
      throw new Error(`${id}: item ${idx} ${child.status}: ${error}`);
    }
  }
  const p = await d.items.progress(runId, h.key);
  const n = p.n;
  const began = p.settled + p.started;
  let room = Math.min(n - began, h.concurrency - p.started);
  if (room > 0 && d.budgetLeft && (await d.budgetLeft(runId, id, ctx.run.projectId)) <= 0) {
    await d.items.skipRest(runId, h.key, NO_BUDGET);
    room = 0;
  }
  try {
    const inputs = await d.items.inputs(runId, h.key, began, room);
    const labels = room > 0 ? await d.items.rows(runId, h.key, began - 1, room) : [];
    for (const [k, input] of inputs.entries()) {
      const facts = labels[k]?.facts;
      const child = await d.startChild({ workflowId: h.workflowId, input: input as Record<string, unknown>, parent, key: `map:${h.key}:${began + k}`, from: 'node', item: { index: began + k, label: labels[k]?.label ?? null, parallel: h.concurrency > 1, ...facts } })
        .catch(async (e: unknown) => { if (!facts?.cardId || held.failFast) throw e; await d.items.settle(runId, held.key, began + k, { error: (e as Error).message }); return null; });
      if (child) await d.items.markStarted(runId, h.key, began + k, child);
    }
  } catch (e) {
    await cancelPending(`An item of ${id} could not start.`);
    throw e;
  }
  const done = (await d.items.progress(runId, h.key)).settled;
  if (done < n) return { port: null, park: { ...parkFor(`Waiting for ${n - done} of ${n} items of ${id}.`, { kind: 'children' }, null), state: h } };
  const { results, errors } = await d.items.collect(runId, h.key);
  const items = c.itemsKey ? await Promise.all((await d.items.rows(runId, h.key)).map(async (r) => runItemOf(r, r.child ? (await d.child(r.child))?.costUsd ?? null : null))) : [];
  return { port: 'next', writes: { [c.output]: results, ...(c.errors ? { [c.errors]: errors } : {}), ...(c.itemsKey ? { [c.itemsKey]: items.filter(Boolean) } : {}) } };
}

export const step: StepExecutor = { idempotent: true, run: runMap };
