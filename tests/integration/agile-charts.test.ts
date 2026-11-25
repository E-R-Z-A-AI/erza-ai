import { describe, expect, it } from 'vitest';
import type { RoundProgress, WorkReports } from '../../contracts/agile-charts.ts';
import type { Iteration } from '../../contracts/iterations.ts';
import { agileAccess } from '../../server/src/features/agile/index.ts';
import { OwnerAuthoriser } from '../../server/src/features/access/index.ts';
import { boardWorld } from '../support/board.ts';
import { seed, workPath } from '../support/agile.ts';

const HOUR = 3_600_000;
const iso = (t: number) => new Date(t).toISOString();
const ON = { ACC_AGILE_ITERATIONS_ENABLED: '1' };

async function world(env: Record<string, string> = ON) {
  const w = boardWorld(env);
  const it = <T = { iteration: Iteration }>(p: string, method = 'GET', body?: unknown) => w.call<T & { error?: string }>(workPath(w, `/iterations${p}`), method, body);
  const round = async (name: string, cardIds: string[], extra: Record<string, unknown> = {}) => {
    const made = (await it('', 'POST', { name, goal: '', ...extra })).body.iteration;
    expect((await it(`/${made.id}`, 'PATCH', { version: made.version, cardIds })).status).toBe(200);
    return made;
  };
  return { w, it, round };
}

describe('the three read routes sit behind the owner only', () => {
  it('declare agile.read and keep every one out of an agent grant', () => {
    const keys = ['GET /api/projects/:id/work/estimates', 'GET /api/projects/:id/work/iterations/:iid/progress', 'GET /api/projects/:id/work/reports'];
    const authoriser = new OwnerAuthoriser();
    for (const key of keys) {
      const row = agileAccess[key];
      expect(row, key).toBeDefined();
      expect(row === 'public' ? null : row.action, key).toBe('agile.read');
      expect(authoriser.can({ id: 's', kind: 'agent', instance: 'local' }, 'agile.read').allow).toBe(false);
    }
  });
});

describe('round progress', () => {
  it('follows a round after its start, a card added later and an approval', async () => {
    const x = await world();
    try {
      const a = await x.w.add('Price rounding');
      const b = await x.w.add('Receipt layout');
      const c = await x.w.add('Added later');
      const round = await x.round('Checkout polish', [a.id, b.id]);
      expect((await x.it(`/${round.id}/commit`, 'POST', {})).status).toBe(200);
      const running = (await x.it<{ iterations: Iteration[] }>('')).body.iterations[0];
      expect((await x.it(`/${round.id}`, 'PATCH', { version: running.version, cardIds: [a.id, b.id, c.id] })).status).toBe(200);
      await x.w.call(`/cards/${b.id}/move`, 'POST', { status: 'in_review' });
      await seed.done(x.w, a, iso(Date.now()));

      const res = await x.w.call<RoundProgress>(workPath(x.w, `/iterations/${round.id}/progress`));
      expect(res.status).toBe(200);
      const last = res.body.days.at(-1)!;
      expect(res.body.iterationId).toBe(round.id);
      expect(res.body.today).toBe(last.day);
      expect(last).toMatchObject({ scope: 3, finished: 2, approved: 1 });
    } finally { await x.w.close(); }
  }, 90_000);

  it('is 404 when rounds are off, and for a round the project does not have', async () => {
    const off = await world({});
    try { expect((await off.w.call(workPath(off.w, '/iterations/any/progress'))).status).toBe(404); } finally { await off.w.close(); }
    const on = await world();
    try { expect((await on.w.call(workPath(on.w, '/iterations/nope/progress'))).status).toBe(404); } finally { await on.w.close(); }
  }, 90_000);
});

describe('reports', () => {
  it('lists a finished and a running round, with approvals counted inside each window', async () => {
    const x = await world();
    try {
      const a = await x.w.add('Finished work');
      const b = await x.w.add('Running work');
      await x.w.call(workPath(x.w, `/cards/${a.id}/estimate`), 'PUT', { usd: 2 });
      await seed.run(x.w, a, { cost: 6 });
      const first = await x.round('First round', [a.id]);
      await x.it(`/${first.id}/commit`, 'POST', {});
      await seed.done(x.w, a, iso(Date.now()));
      expect((await x.it(`/${first.id}/close`, 'POST', {})).status).toBe(200);
      const second = await x.round('Second round', [b.id]);
      expect((await x.it(`/${second.id}/commit`, 'POST', { confirmOver: true })).status).toBe(200);

      const r = (await x.w.call<WorkReports>(workPath(x.w, '/reports'))).body;
      expect(r.by).toBe('round');
      expect(r.periods.map((p) => [p.label, p.running, p.approved])).toEqual([['First round', false, 1], ['Second round', true, 0]]);
      expect(r.periods[0].planned).toBe(1);
      expect(r.estimates.rows[0]).toMatchObject({ cardId: a.id, estimateUsd: 2, actualUsd: 6, ratio: 3 });
      expect(r.queue.points.length).toBeGreaterThan(0);
      expect(r.velocity.cardsApproved).toBe(1);
    } finally { await x.w.close(); }
  }, 90_000);

  it('falls back to calendar weeks with rounds off, and keeps an unknown cost unknown', async () => {
    const x = await world({});
    try {
      const c = await x.w.add('Unpriced');
      await x.w.call(workPath(x.w, `/cards/${c.id}/estimate`), 'PUT', { usd: 3 });
      await seed.run(x.w, c, { cost: null });
      await seed.done(x.w, c, iso(Date.now() - HOUR));
      const r = (await x.w.call<WorkReports>(workPath(x.w, '/reports?periods=3'))).body;
      expect(r.by).toBe('week');
      expect(r.periods).toHaveLength(3);
      expect(r.periods.at(-1)).toMatchObject({ approved: 1, planned: null, running: true, usd: 0, unknownRuns: 1 });
      expect(r.estimates.rows[0]).toMatchObject({ actualUsd: null, ratio: null, unknownRuns: 1 });
    } finally { await x.w.close(); }
  }, 90_000);

  it('refuses a period count that is not a whole number in range', async () => {
    const x = await world({});
    try {
      for (const bad of ['0', '-1', 'many', '99']) expect((await x.w.call(workPath(x.w, `/reports?periods=${bad}`))).status, bad).toBe(400);
      expect((await x.w.call(workPath(x.w, '/reports?periods=1'))).status).toBe(200);
    } finally { await x.w.close(); }
  }, 90_000);
});
