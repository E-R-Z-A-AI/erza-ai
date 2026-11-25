import { describe, expect, it } from 'vitest';
import type { RoutingDecideResponse } from '../../contracts/api.ts';
import { signalFor } from '../../server/src/features/routing/index.ts';
import { boardWorld } from '../support/board.ts';
import { waitFor } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';
import { makeApp } from '../support/app.ts';
import { plainRepo } from '../support/fixture.ts';
import { FULL } from '../support/routing.ts';

const dies = scriptedProvider('claude', async () => { throw new Error('could not start'); });
const worked = scriptedProvider('claude', async (ctx) => {
  ctx.emit({ kind: 'tool', phase: 'call', toolId: 't', name: 'Edit', summary: 'a.ts' });
  ctx.emit({ kind: 'result', ok: false, subtype: 'error' });
});

async function startOn(provider: ReturnType<typeof scriptedProvider>) {
  const app = makeApp({}, [provider]);
  app.services.routerDeps.choices = async () => FULL;
  const p = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: plainRepo('escalate', `p${Math.random().toString(36).slice(2, 8)}`) } })).body.project;
  const id = (await app.json<RoutingDecideResponse>('/api/routing/decide', { method: 'POST', body: { projectId: p.id, text: 'fix the parser', kind: 'change' } })).body.decision.id;
  const stamp = app.services.router.take(id, { profileId: 'claude:sonnet', model: 'claude-sonnet-5-5' })!;
  const created = app.sessions.create(app.registry.require(p.id), 'claude', 'fix the parser', undefined, { routing: stamp });
  await waitFor(async () => ['failed', 'completed', 'limited'].includes(app.sessions.get(created.id)!.status));
  return { app, sid: created.id };
}

describe('failureKind in the task log', () => {
  it('tells a start failure from failed work', async () => {
    const a = await startOn(dies);
    const b = await startOn(worked);
    await waitFor(async () => a.app.services.taskLog.read().length > 0 && b.app.services.taskLog.read().length > 0);
    expect(a.app.services.taskLog.read()[0]).toMatchObject({ outcome: 'failed', failureKind: 'start', source: 'chat' });
    expect(b.app.services.taskLog.read()[0]).toMatchObject({ failureKind: 'work', routing: { kind: 'change' } });
  }, 60_000);
});

describe('retry on a stronger tier', () => {
  it('proposes one tier above after failed work, and never after a start failure', async () => {
    const work = await startOn(worked);
    const up = await work.app.json<RoutingDecideResponse>('/api/routing/escalate', { method: 'POST', body: { sessionId: work.sid } });
    expect(up.status).toBe(200);
    expect(up.body.decision.floor).toBe('strong');
    expect(up.body.decision.chosen?.tier).toBe('strong');
    expect(up.body.decision.attempt).toBe(2);
    expect(work.app.services.taskLog.readOutcomes()).toEqual([expect.objectContaining({ sessionId: work.sid, signal: 'failed' })]);
    const start = await startOn(dies);
    expect((await start.app.json('/api/routing/escalate', { method: 'POST', body: { sessionId: start.sid } })).status).toBe(409);
  }, 60_000);

  it('is off when the setting says so', async () => {
    const app = makeApp({ ACC_ROUTING_ESCALATION: 'off' }, [worked]);
    expect((await app.json('/api/routing/escalate', { method: 'POST', body: { sessionId: 'x' } })).status).toBe(404);
  });
});

describe('quality signals from the board', () => {
  it('maps card moves to outcome signals', () => {
    expect(signalFor('in_review', 'todo')).toBe('review-rejected');
    expect(signalFor('in_review', 'done')).toBe('approved');
    expect(signalFor('done', 'todo')).toBe('reopened');
    expect(signalFor('todo', 'in_progress')).toBeNull();
    expect(signalFor(undefined, 'todo')).toBeNull();
  });

  it('a card leaving review for to do appends review-rejected for its latest session', async () => {
    const w = boardWorld();
    try {
      const card = await w.add('Rework me');
      await w.app.services.board.attach(w.projectId, card.id, 'session-1', null);
      await w.call(`/cards/${card.id}/move`, 'POST', { status: 'in_review' });
      await w.call(`/cards/${card.id}/move`, 'POST', { status: 'todo' });
      const log = w.app.services.taskLog;
      await waitFor(async () => log.readOutcomes().length > 0);
      expect(log.readOutcomes()).toEqual([expect.objectContaining({ sessionId: 'session-1', signal: 'review-rejected' })]);
    } finally { await w.close(); }
  }, 60_000);
});

describe('retry stronger for a runtime-default session and by handoff', () => {
  it('reads the tier of the model the runtime reported, and a handoff with the decision carries the attempt', async () => {
    const app = makeApp({}, [worked]);
    app.services.routerDeps.choices = async () => FULL;
    const p = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: plainRepo('retry', `p${Math.random().toString(36).slice(2, 8)}`) } })).body.project;
    const first = await app.json<RoutingDecideResponse>('/api/routing/decide', { method: 'POST', body: { projectId: p.id, text: 'fix it', kind: 'change' } });
    const stamp = app.services.router.take(first.body.decision.id, { profileId: 'claude', model: null })!;
    const s = app.sessions.create(app.registry.require(p.id), 'claude', 'fix it', undefined, { routing: { ...stamp, tier: null, chosenModel: null }, model: 'claude-sonnet-5-5' });
    await waitFor(async () => app.sessions.get(s.id)!.status === 'failed');
    const up = await app.json<RoutingDecideResponse>('/api/routing/escalate', { method: 'POST', body: { sessionId: s.id, preview: true } });
    expect(up.body.decision.floor).toBe('strong');
    expect(app.services.taskLog.readOutcomes()).toHaveLength(0);
    const real = await app.json<RoutingDecideResponse>('/api/routing/escalate', { method: 'POST', body: { sessionId: s.id } });
    const hand = await app.json<{ session: { routing?: { attempt: number; source: string } } }>(`/api/sessions/${s.id}/handoff`, { method: 'POST', body: { profileId: 'claude', decisionId: real.body.decision.id } });
    expect(hand.body.session.routing).toMatchObject({ attempt: 2, source: 'handoff' });
  }, 60_000);
});
