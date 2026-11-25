import type { DynamicBindings } from '../../../engine/dynamic-port.ts';
import type { NodeContext } from '../../../engine/steps.ts';
import { itemRowOf, type MapConfig } from './items.ts';
import type { MapHeld } from './step.ts';

// A freed place takes the next ready card of the board, by the same rules as board.ready, never one this map already holds.
export async function refill(ctx: NodeContext, c: MapConfig, h: MapHeld, d: DynamicBindings): Promise<void> {
  const project = ctx.bindings.project;
  const projectId = ctx.run.projectId;
  if (!project?.ready || !projectId) return;
  const runId = ctx.run.id;
  const p = await d.items.progress(runId, h.key);
  const queued = p.n - p.settled - p.started;
  const rows = await d.items.rows(runId, h.key);
  const held = rows.flatMap((r) => (r.facts?.cardId ? [r.facts.cardId] : []));
  const room = Math.min(h.concurrency - p.started - queued, d.limits.mapMax - p.n, project.limits.cardsPerRun - held.length, c.refill?.config?.max ?? Infinity);
  if (room <= 0) return;
  if (d.budgetLeft && (await d.budgetLeft(runId, ctx.node.id, projectId)) <= 0) return;
  const running = rows.filter((r) => (r.state === 'started' || r.state === 'new') && r.facts?.cardId).map((r) => r.facts!.cardId!);
  const { max: _max, ...rules } = c.refill?.config ?? {};
  const wave = (await project.ready({ runId, projectId, ...rules, max: room, exclude: held, running })).filter((w) => !held.includes(w.cardId)).slice(0, room);
  if (wave.length) await d.items.append(runId, h.key, p.n, wave.map((item, k) => itemRowOf(ctx, c, d.limits.itemLabelChars, item, p.n + k)));
}
