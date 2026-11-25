import type { ItemFacts, MapItemWrite } from '../../../engine/map-store.ts';
import { itemLabelOf } from '../../../engine/map-items.ts';
import type { Expr } from '../../../engine/step-access.ts';
import type { NodeContext } from '../../../engine/steps.ts';

export interface MapConfig {
  items: Expr; workflowId: string | Expr; input?: Record<string, Expr>; output: string; errors?: string; concurrency?: number; onItemError?: 'fail-fast' | 'collect-errors';
  label?: Expr; itemsKey?: string; card?: Expr; writes?: Expr;
  refill?: { from: 'board.ready'; config?: { undeclared?: 'alone' | 'parallel'; dependsOn?: 'done' | 'integrated'; max?: number } };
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

export const itemRowOf = (ctx: NodeContext, c: MapConfig, chars: number, item: unknown, index: number): MapItemWrite => ({
  input: c.input ? Object.fromEntries(Object.entries(c.input).map(([k, e]) => [k, ctx.evaluate(e, { item, index })])) : { item, index },
  label: c.label ? itemLabelOf(ctx.evaluate(c.label, { item, index }), chars) : null,
  facts: factsOf(ctx, c, { item, index }),
});
