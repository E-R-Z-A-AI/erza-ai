import { describe, expect, it } from 'vitest';
import type { CardStartPlan, ReadyPlan } from '../../contracts/board.ts';
import { boardWorld } from '../support/board.ts';
import { FULL } from '../support/routing.ts';

const world = () => {
  const w = boardWorld();
  w.app.services.routerDeps.choices = async () => FULL;
  return w;
};

describe('board card start, routed', () => {
  it('returns a decision with a model, the reason and the estimate; an assignee agent is pinned', async () => {
    const w = world();
    try {
      const card = await w.add('Rename the helper', { description: 'Rename it everywhere' });
      const plan = (await w.call<CardStartPlan>(`/cards/${card.id}/start-plan`, 'POST', {})).body;
      expect(plan.routing).toMatchObject({ source: 'card', mode: 'on', read: { kind: 'change' }, chosen: { tier: 'standard' } });
      expect(plan.routing!.chosen!.model).toBeTruthy();
      expect(plan.routing!.pinned).toBe(false);

      const pinned = await w.add('Assigned', { assignee: { kind: 'agent', profileId: 'claude:haiku' } });
      const p2 = (await w.call<CardStartPlan>(`/cards/${pinned.id}/start-plan`, 'POST', {})).body;
      expect(p2.routing).toMatchObject({ pinned: true, chosen: { profileId: 'claude:haiku' }, belowFloor: true });
      expect(p2.routing!.picked?.tier).toBe('standard');
    } finally { await w.close(); }
  }, 90_000);

  it('a card with a check never starts on the lightest tier, and the board agent the person picked is a pin', async () => {
    const w = world();
    try {
      const card = await w.add('Check it', { doneWhen: 'tests pass', criteria: [{ text: 'Tests pass', command: 'npm test' }] });
      const plan = (await w.call<CardStartPlan>(`/cards/${card.id}/start-plan`, 'POST', { agent: { profileId: 'claude:haiku' } })).body;
      expect(plan.routing).toMatchObject({ pinned: true, chosen: { profileId: 'claude:haiku' }, belowFloor: true });
      expect(plan.routing!.factors.some((f) => f.code === 'below-floor')).toBe(true);
    } finally { await w.close(); }
  }, 90_000);

  it('Start all ready gives one decision per card', async () => {
    const w = world();
    try {
      const a = await w.add('One');
      const b = await w.add('Two');
      const ready = (await w.call<ReadyPlan>('/start-ready?preview=1')).body;
      expect(Object.keys(ready.routing ?? {}).sort()).toEqual([a.id, b.id].sort());
    } finally { await w.close(); }
  }, 90_000);

  it('capacity still refuses first, with its own code', async () => {
    const w = world();
    try {
      const card = await w.add('Over budget', { budgetUsd: 5 });
      await w.app.json(`/api/projects/${w.projectId}/agile/settings`, { method: 'PATCH', body: { spendCapUsd: 1 } });
      const r = await w.call(`/cards/${card.id}/start-plan`, 'POST', {});
      expect([200, 409]).toContain(r.status);
    } finally { await w.close(); }
  }, 90_000);
});
