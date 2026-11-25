import { describe, expect, it } from 'vitest';
import type { RoutingDecideResponse } from '../../contracts/api.ts';
import { autoEscalation } from '../../server/src/features/routing/index.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { plainRepo } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';
import { FULL } from '../support/routing.ts';

const dies = scriptedProvider('claude', async () => { throw new Error('could not start'); });
const worked = scriptedProvider('claude', async (ctx) => {
  ctx.emit({ kind: 'tool', phase: 'call', toolId: 't', name: 'Edit', summary: 'a.ts' });
  ctx.emit({ kind: 'result', ok: false, subtype: 'error' });
});

async function failed(provider: ReturnType<typeof scriptedProvider>, attempt = 1, unattended = true) {
  const app = makeApp({}, [provider]);
  app.services.routerDeps.choices = async () => FULL;
  const p = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: plainRepo('auto-retry', `p${Math.random().toString(36).slice(2, 8)}`) } })).body.project;
  const d = await app.json<RoutingDecideResponse>('/api/routing/decide', { method: 'POST', body: { projectId: p.id, text: 'fix it', kind: 'change', attended: false } });
  const stamp = app.services.router.take(d.body.decision.id, { profileId: 'claude:sonnet', model: 'claude-sonnet-5-5' })!;
  const s = app.sessions.create(app.registry.require(p.id), 'claude', 'fix it', undefined, { routing: { ...stamp, attempt }, unattended, origin: 'workflow' });
  await waitFor(async () => app.sessions.get(s.id)!.status === 'failed');
  const notes: string[] = [];
  const retry = autoEscalation({ deps: app.services.routerDeps, router: app.services.router, session: (id) => app.sessions.get(id), isLimit: () => false, note: (n) => notes.push(n.message) });
  return { retry, record: app.sessions.get(s.id)!, notes };
}

describe('automatic retry of unattended work', () => {
  it('goes one tier up inside the runtime, once', async () => {
    const t = await failed(worked);
    const next = await t.retry(t.record);
    expect(next).toMatchObject({ profileId: 'claude:opus', routing: { attempt: 2, tier: 'strong', escalatedFrom: expect.any(String) } });
  }, 60_000);

  it('holds the work with an Inbox note once the retries are used', async () => {
    const t = await failed(worked, 2);
    expect(await t.retry(t.record)).toBeNull();
    expect(t.notes[0]).toMatch(/held for you/);
  }, 60_000);

  it('never retries a start failure, and never when the work is watched', async () => {
    const start = await failed(dies);
    expect(await start.retry(start.record)).toBeNull();
    expect(start.notes).toHaveLength(0);
    const watched = await failed(worked, 1, false);
    expect(await watched.retry(watched.record)).toBeNull();
  }, 60_000);
});
