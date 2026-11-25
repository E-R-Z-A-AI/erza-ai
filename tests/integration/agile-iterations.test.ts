import { Hono, type Context } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AuditRow } from '../../contracts/api.ts';
import type { BoardCard } from '../../contracts/board.ts';
import type { CarryProposal, Iteration, IterationPlan } from '../../contracts/iterations.ts';
import { authorise, LocalIdentity, OwnerAuthoriser } from '../../server/src/features/access/index.ts';
import { agileAccess, agileRoutes, estimateRoutes, iterationRoutes } from '../../server/src/features/agile/index.ts';
import { AGILE_MIGRATIONS } from '../../server/src/features/agile/migrations.ts';
import { routeAccess } from '../../server/src/route-access.ts';
import { CREDENTIAL_KEY } from '../../server/src/shared/security.ts';
import { boardWorld, type BoardWorld } from '../support/board.ts';
import { seed, workPath } from '../support/agile.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
type Res<T> = { status: number; body: T & { error?: string; code?: string } };

async function world(env: Record<string, string> = { ACC_AGILE_ITERATIONS_ENABLED: '1' }) {
  const w = boardWorld(env);
  const it = <T = { iteration: Iteration }>(p: string, method = 'GET', body?: unknown) => w.call(workPath(w, `/iterations${p}`), method, body) as Promise<Res<T>>;
  const estimated = async (title: string, usd: number | null, reviewRounds = 1) => {
    const c = await w.add(title);
    if (usd !== null) await w.call(workPath(w, `/cards/${c.id}/estimate`), 'PUT', { usd, reviewRounds });
    return c;
  };
  const make = async (name = 'Sprint one', extra: Record<string, unknown> = {}) => (await it('', 'POST', { name, goal: 'Ship it', ...extra })).body.iteration;
  const patch = async (i: Iteration, body: Record<string, unknown>) => it(`/${i.id}`, 'PATCH', { version: i.version, ...body });
  const reload = async (i: Iteration) => (await it<{ iterations: Iteration[] }>('')).body.iterations.find((x) => x.id === i.id)!;
  const plan = async (i: Iteration) => (await it<IterationPlan>(`/${i.id}/plan`)).body;
  return { w, it, estimated, make, patch, reload, plan };
}
type World = Awaited<ReturnType<typeof world>>;
const audits = (w: BoardWorld) => w.app.services.audit.snapshot({ area: 'agile' }).rows as AuditRow[];

async function planned(x: World, capacity: { reviews: number; usd: number | null }) {
  const cards = [await x.estimated('a', 1), await x.estimated('b', 2), await x.estimated('c', 3, 2), await x.estimated('d', 4)];
  let it = await x.make();
  expect((await x.patch(it, { cardIds: cards.map((c) => c.id), capacity })).status).toBe(200);
  it = await x.reload(it);
  return { cards, it };
}

describe('iterations are optional and off by default (AC-11)', () => {
  it('answers 404 on every iteration route while off, then gives a 7-day window once the project turns them on', async () => {
    const x = await world({});
    try {
      expect((await x.it('')).status).toBe(404);
      expect((await x.it('', 'POST', { name: 'No' })).status).toBe(404);
      expect((await x.it('/any/plan')).status).toBe(404);
      expect((await x.w.call<{ iterations: boolean }>(workPath(x.w, '/settings'))).body.iterations).toBe(false);
      expect((await x.w.call(`/api/projects/${x.w.projectId}`, 'PATCH', { agile: { iterations: true } })).status).toBe(200);
      expect((await x.w.call<{ iterations: boolean }>(workPath(x.w, '/settings'))).body.iterations).toBe(true);
      const made = await x.make('Week one');
      expect(Date.parse(made.endsAt) - Date.parse(made.startsAt)).toBe(7 * DAY);
      expect(made).toMatchObject({ state: 'planned', capacity: { reviews: 0, usd: null } });
      expect(audits(x.w).some((r) => r.action === 'agile settings changed')).toBe(true);
    } finally { await x.w.close(); }
  }, 90_000);

  it('lets a project override the instance default either way', async () => {
    const x = await world();
    try {
      expect((await x.it('')).status).toBe(200);
      await x.w.call(`/api/projects/${x.w.projectId}`, 'PATCH', { agile: { iterations: false } });
      expect((await x.it('')).status).toBe(404);
    } finally { await x.w.close(); }
  }, 90_000);
});

describe('planning', () => {
  it('adds up estimated dollars and reviews, counting a card with none as one review (AC-2, AC-4)', async () => {
    const x = await world();
    try {
      const { it } = await planned(x, { reviews: 10, usd: 100 });
      expect((await x.plan(it)).load).toEqual({ cards: 4, estimatedUsd: 10, estimatedReviews: 5, unestimated: 0 });
      const bare = await x.estimated('bare', null);
      await x.patch(it, { cardIds: [...it.cardIds, bare.id] });
      expect((await x.plan(await x.reload(it))).load).toEqual({ cards: 5, estimatedUsd: 10, estimatedReviews: 6, unestimated: 1 });
    } finally { await x.w.close(); }
  }, 90_000);

  it('refuses a stale version, a card of another project, a name too long and an end before the start', async () => {
    const x = await world();
    try {
      const it = await x.make();
      expect((await x.patch(it, { name: 'Renamed' })).status).toBe(200);
      expect((await x.patch(it, { name: 'Again' })).status).toBe(409);
      const fresh = await x.reload(it);
      expect((await x.patch(fresh, { cardIds: ['nope'] })).status).toBe(404);
      expect((await x.patch(fresh, { name: 'one two three four five six seven eight nine' })).status).toBe(400);
      expect((await x.patch(fresh, { endsAt: '2000-01-01T00:00:00Z' })).status).toBe(400);
      expect((await x.patch(fresh, { capacity: { reviews: -1 } })).status).toBe(400);
    } finally { await x.w.close(); }
  }, 90_000);

  it('holds a card in one open iteration at a time', async () => {
    const x = await world();
    try {
      const card = await x.estimated('Shared', 1);
      const first = await x.make('First');
      const second = await x.make('Second');
      expect((await x.patch(first, { cardIds: [card.id] })).status).toBe(200);
      const res = await x.patch(second, { cardIds: [card.id] });
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/already in First/);
    } finally { await x.w.close(); }
  }, 90_000);
});

describe('commit (AC-1, AC-3)', () => {
  it('warns over capacity, refuses without a confirmation, and audits the confirmed commit (AC-3)', async () => {
    const x = await world();
    try {
      const { it } = await planned(x, { reviews: 3, usd: 8 });
      expect((await x.plan(it)).verdict).toBe('over-both');
      const refused = await x.it(`/${it.id}/commit`, 'POST', {});
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('over-capacity');
      expect((await x.reload(it)).state).toBe('planned');
      const done = await x.it(`/${it.id}/commit`, 'POST', { confirmOver: true });
      expect(done.status).toBe(200);
      expect(done.body.iteration).toMatchObject({ state: 'active' });
      expect(done.body.iteration.committedCardIds).toHaveLength(4);
      expect(audits(x.w).find((r) => r.action === 'iteration committed')).toMatchObject({ actor: 'person', detail: expect.stringContaining('over-both, confirmed') });
    } finally { await x.w.close(); }
  }, 90_000);

  it('commits a plan within capacity with no confirmation and says verdict within', async () => {
    const x = await world();
    try {
      const { it } = await planned(x, { reviews: 10, usd: 20 });
      expect((await x.plan(it)).verdict).toBe('within');
      expect((await x.it(`/${it.id}/commit`, 'POST', {})).status).toBe(200);
      expect((await x.it(`/${it.id}/commit`, 'POST', {})).status).toBe(409);
    } finally { await x.w.close(); }
  }, 90_000);

  it('never allows a second active iteration, in the index or in the route (AC-1)', async () => {
    const x = await world();
    try {
      const a = await x.make('A');
      const b = await x.make('B');
      expect((await x.it(`/${a.id}/commit`, 'POST', {})).status).toBe(200);
      const second = await x.it(`/${b.id}/commit`, 'POST', {});
      expect(second.status).toBe(409);
      expect(second.body.code).toBe('iteration-active');
      const db = await x.w.app.services.board.db.open();
      await expect(db.run("UPDATE agile_iteration SET state = 'active' WHERE id = $1", [b.id])).rejects.toThrow();
    } finally { await x.w.close(); }
  }, 90_000);
});

describe('the dollar ceiling after commit (AC-5)', () => {
  it('refuses a start that would push spent plus in flight over the capacity, with the same code as the review limit', async () => {
    const x = await world();
    try {
      const running = await x.w.add('Running');
      const next = await x.w.add('Next', { budgetUsd: 3 });
      const it = await x.make();
      await x.patch(it, { capacity: { reviews: 10, usd: 8 }, cardIds: [running.id, next.id] });
      await x.it(`/${it.id}/commit`, 'POST', { confirmOver: true });
      const db = await x.w.app.services.board.db.open();
      await db.run("UPDATE board_card SET status = 'in_progress', budget_usd = 6 WHERE id = $1", [running.id]);
      const plan = await x.w.call<{ code?: string }>(`/cards/${next.id}/start-plan`, 'POST', {});
      expect(plan.status).toBe(409);
      expect(plan.body.code).toBe('spend-full');
      await db.run('UPDATE board_card SET budget_usd = 4 WHERE id = $1', [running.id]);
      expect((await x.w.call(`/cards/${next.id}/start-plan`, 'POST', {})).status).toBe(200);
    } finally { await x.w.close(); }
  }, 90_000);

  it('counts money already spent since the commit', async () => {
    const x = await world();
    try {
      const spent = await x.w.add('Spent');
      const next = await x.w.add('Next', { budgetUsd: 3 });
      const it = await x.make();
      await x.patch(it, { capacity: { reviews: 10, usd: 8 }, cardIds: [spent.id, next.id] });
      await x.it(`/${it.id}/commit`, 'POST', { confirmOver: true });
      await seed.run(x.w, spent, { cost: 6, start: new Date(Date.now() + 1000).toISOString() });
      expect((await x.w.call<{ code?: string }>(`/cards/${next.id}/start-plan`, 'POST', {})).body.code).toBe('spend-full');
    } finally { await x.w.close(); }
  }, 90_000);

  it('sets no ceiling when the person set no dollar capacity', async () => {
    const x = await world();
    try {
      const card = await x.w.add('Free', { budgetUsd: 500 });
      const it = await x.make();
      await x.patch(it, { cardIds: [card.id] });
      await x.it(`/${it.id}/commit`, 'POST', {});
      expect((await x.w.call(`/cards/${card.id}/start-plan`, 'POST', {})).status).toBe(200);
    } finally { await x.w.close(); }
  }, 90_000);
});

describe('scope after commit (AC-6)', () => {
  it('logs a card added later as a scope change and keeps the committed scope', async () => {
    const x = await world();
    try {
      const { it, cards } = await planned(x, { reviews: 10, usd: 100 });
      await x.it(`/${it.id}/commit`, 'POST', {});
      const late = await x.estimated('late', 1);
      const live = await x.reload(it);
      expect((await x.patch(live, { cardIds: [...live.cardIds, late.id] })).status).toBe(200);
      const after = await x.plan(await x.reload(it));
      expect(after.iteration.committedCardIds.sort()).toEqual(cards.map((c) => c.id).sort());
      expect(after.iteration.cardIds).toContain(late.id);
      expect(after.changes).toEqual([expect.objectContaining({ kind: 'added', cardId: late.id })]);
    } finally { await x.w.close(); }
  }, 90_000);
});

describe('the window ends by itself (AC-7)', () => {
  it('moves to ended once, fires one event and changes no card', async () => {
    const x = await world();
    try {
      const card = await x.w.add('Working');
      await x.w.call(`/cards/${card.id}/move`, 'POST', { status: 'in_review' });
      const it = await x.make('Short', { startsAt: new Date(Date.now() - 3 * HOUR).toISOString(), endsAt: new Date(Date.now() - HOUR).toISOString() });
      await x.patch(it, { cardIds: [card.id] });
      await x.it(`/${it.id}/commit`, 'POST', {});
      const events: string[] = [];
      x.w.app.services.events.on((e) => { if (e.name.startsWith('iteration-')) events.push(e.name); });
      await x.w.app.services.agile.tick();
      await x.w.app.services.agile.tick();
      expect((await x.reload(it)).state).toBe('ended');
      expect(events).toEqual(['iteration-ended']);
      expect((await x.w.call<{ card: BoardCard }>(`/cards/${card.id}`)).body.card.status).toBe('in_review');
      expect(audits(x.w).filter((r) => r.action === 'iteration ended')).toEqual([expect.objectContaining({ actor: 'app' })]);
    } finally { await x.w.close(); }
  }, 90_000);

  it('does not end it when auto-end is off', async () => {
    const x = await world({ ACC_AGILE_ITERATIONS_ENABLED: '1', ACC_AGILE_AUTO_END: '0' });
    try {
      const it = await x.make('Short', { startsAt: new Date(Date.now() - 3 * HOUR).toISOString(), endsAt: new Date(Date.now() - HOUR).toISOString() });
      await x.it(`/${it.id}/commit`, 'POST', {});
      await x.w.app.services.agile.tick();
      expect((await x.reload(it)).state).toBe('active');
    } finally { await x.w.close(); }
  }, 90_000);
});

describe('closing and carry-over (AC-8, AC-9)', () => {
  async function ended(x: World) {
    const todo = await x.w.add('Not started');
    const review = await x.w.add('In review');
    const finished = await x.w.add('Finished');
    await x.w.call(`/cards/${review.id}/move`, 'POST', { status: 'in_review' });
    await seed.done(x.w, finished, new Date().toISOString());
    const it = await x.make('Done soon', { startsAt: new Date(Date.now() - 3 * HOUR).toISOString(), endsAt: new Date(Date.now() - HOUR).toISOString() });
    await x.patch(it, { cardIds: [todo.id, review.id, finished.id] });
    await x.it(`/${it.id}/commit`, 'POST', {});
    await x.w.app.services.agile.tick();
    return { it: await x.reload(it), todo, review, finished };
  }

  it('proposes carry-over with the card in review first and applies only what is listed (AC-8)', async () => {
    const x = await world();
    try {
      const { it, todo, review, finished } = await ended(x);
      const next = await x.make('Next');
      const proposal = (await x.it<CarryProposal>(`/${it.id}/carry-over`)).body;
      expect(proposal.carryOver.to).toEqual({ kind: 'iteration', id: next.id });
      expect(proposal.carryOver.cardIds).toEqual([review.id, todo.id]);
      expect(proposal.carryOver.reason).toEqual({ [review.id]: 'in-review', [todo.id]: 'not-started' });
      expect(proposal.carryOver.cardIds).not.toContain(finished.id);

      const closed = await x.it(`/${it.id}/close`, 'POST', { carryOver: { cardIds: [todo.id], to: { kind: 'iteration', id: next.id }, reason: {}, release: [review.id] } });
      expect(closed.status).toBe(200);
      expect(closed.body.iteration.state).toBe('closed');
      expect((await x.reload(next)).cardIds).toEqual([todo.id]);
      expect(audits(x.w).find((r) => r.action === 'iteration closed')).toMatchObject({ actor: 'person' });
    } finally { await x.w.close(); }
  }, 90_000);

  it('refuses to send a card in review back to the backlog, and carries only cards of the iteration', async () => {
    const x = await world();
    try {
      const { it, review, todo, finished } = await ended(x);
      const toBacklog = (cardIds: string[], release: string[] = []) => x.it(`/${it.id}/close`, 'POST', { carryOver: { cardIds, to: { kind: 'backlog' }, reason: {}, release } });
      const refused = await toBacklog([review.id]);
      expect(refused.status).toBe(409);
      expect(refused.body.error).toMatch(/stays with you/);
      expect((await toBacklog([finished.id])).status).toBe(400);
      expect((await toBacklog(['not-in-it'])).status).toBe(400);
      expect((await x.reload(it)).state).toBe('ended');
      expect((await toBacklog([todo.id], [review.id])).status).toBe(200);
    } finally { await x.w.close(); }
  }, 90_000);

  it('proposes the backlog when no iteration is next, leaving a card in review where it is', async () => {
    const x = await world();
    try {
      const { it, review, todo } = await ended(x);
      const proposal = (await x.it<CarryProposal>(`/${it.id}/carry-over`)).body;
      expect(proposal.carryOver.to).toEqual({ kind: 'backlog' });
      expect(proposal.carryOver.cardIds).toEqual([todo.id]);
      expect(proposal.staying).toEqual([review.id]);
    } finally { await x.w.close(); }
  }, 90_000);

  it('frees every decided card from a closed iteration, and keeps a card another iteration holds out of a third (AC-9)', async () => {
    const x = await world();
    try {
      const { it, todo, review } = await ended(x);
      await x.it(`/${it.id}/close`, 'POST', { carryOver: { cardIds: [todo.id], to: { kind: 'backlog' }, reason: {}, release: [review.id] } });
      const other = await x.make('Other');
      const released = await x.patch(other, { cardIds: [review.id, todo.id] });
      expect(released.status).toBe(200);
      const third = await x.make('Third');
      const held = await x.patch(third, { cardIds: [todo.id] });
      expect(held.status).toBe(409);
      expect(held.body.error).toMatch(/already in Other/);
      expect((await x.patch(await x.reload(it), { name: 'Changed' })).status).toBe(409);
    } finally { await x.w.close(); }
  }, 90_000);
});

describe('closing needs a decision for each unfinished card', () => {
  async function started(x: World) {
    const a = await x.w.add('Unfinished A');
    const b = await x.w.add('Unfinished B');
    const it = await x.make('Decide');
    await x.patch(it, { cardIds: [a.id, b.id] });
    await x.it(`/${it.id}/commit`, 'POST', {});
    return { it: await x.reload(it), a, b };
  }

  it('refuses a close with no carry-over, or with a card left undecided, and keeps the iteration open', async () => {
    const x = await world();
    try {
      const { it, a, b } = await started(x);
      const none = await x.it(`/${it.id}/close`, 'POST', {});
      expect(none.status).toBe(400);
      expect(none.body.code).toBe('needs-decision');
      const half = await x.it(`/${it.id}/close`, 'POST', { carryOver: { cardIds: [a.id], to: { kind: 'backlog' }, reason: {} } });
      expect(half.status).toBe(400);
      expect((await x.reload(it)).state).toBe('active');
      const whole = await x.it(`/${it.id}/close`, 'POST', { carryOver: { cardIds: [], to: { kind: 'backlog' }, reason: {}, release: [a.id, b.id] } });
      expect(whole.status).toBe(200);
      const other = await x.make('After');
      expect((await x.patch(other, { cardIds: [a.id, b.id] })).status).toBe(200);
    } finally { await x.w.close(); }
  }, 90_000);

  it('proposes a decision for every unfinished card, so the default answer closes cleanly', async () => {
    const x = await world();
    try {
      const { it, a, b } = await started(x);
      await x.w.call(`/cards/${b.id}/move`, 'POST', { status: 'in_review' });
      const p = (await x.it<CarryProposal>(`/${it.id}/carry-over`)).body;
      const decided = [...p.carryOver.cardIds, ...(p.carryOver.release ?? [])].sort();
      expect(decided).toEqual([a.id, b.id].sort());
      expect((await x.it(`/${it.id}/close`, 'POST', { carryOver: p.carryOver })).status).toBe(200);
    } finally { await x.w.close(); }
  }, 90_000);
});

describe('cards stranded by an earlier close', () => {
  it('are released by the migration, so they can join another iteration', async () => {
    const x = await world();
    try {
      const card = await x.w.add('Stranded');
      const it = await x.make('Old');
      await x.patch(it, { cardIds: [card.id] });
      await x.it(`/${it.id}/commit`, 'POST', {});
      const db = await x.w.app.services.databases.store('structured');
      await db.run("UPDATE agile_iteration SET state = 'closed', closed_at = '2026-01-01T00:00:00Z' WHERE id = $1", [it.id]);
      await db.run('UPDATE agile_iteration_card SET held = FALSE WHERE iteration_id = $1', [it.id]);
      const other = await x.make('New');
      expect((await x.patch(other, { cardIds: [card.id] })).status).toBe(409);
      const migration = AGILE_MIGRATIONS.find((m) => m.id === '003-release-stranded')!;
      await db.run(migration.up);
      expect((await x.patch(await x.reload(other), { cardIds: [card.id] })).status).toBe(200);
    } finally { await x.w.close(); }
  }, 90_000);
});

describe('iteration names are unique per project', () => {
  it('answers 409 to a duplicate name on create and on rename, ignoring case', async () => {
    const x = await world();
    try {
      const first = await x.make('Polish');
      const dup = await x.it('', 'POST', { name: ' polish ' });
      expect(dup.status).toBe(409);
      expect(dup.body.code).toBe('iteration-name-taken');
      const other = await x.make('Other');
      expect((await x.patch(other, { name: 'POLISH' })).status).toBe(409);
      expect((await x.patch(first, { name: 'Polish' })).status).toBe(200);
    } finally { await x.w.close(); }
  }, 90_000);
});

describe('suggested capacity (AC-10)', () => {
  it('suggests from the median approvals and dollars per day, without applying it', async () => {
    const x = await world();
    try {
      for (let day = 0; day < 14; day++) {
        for (let n = 0; n < 3; n++) {
          const c = await x.w.add(`d${day}-${n}`);
          await seed.run(x.w, c, { cost: 2 });
          await seed.done(x.w, c, new Date(Date.now() - (day + 0.5) * DAY).toISOString());
        }
      }
      const it = await x.make();
      const plan = await x.plan(it);
      expect(plan.suggested).toMatchObject({ reviews: 21, usd: 42 });
      expect(plan.suggested.basis).toContain('14 days');
      expect(plan.iteration.capacity).toEqual({ reviews: 0, usd: null });
    } finally { await x.w.close(); }
  }, 120_000);

  it('says there is no history yet and suggests no dollars', async () => {
    const x = await world();
    try {
      const plan = await x.plan(await x.make());
      expect(plan.suggested.usd).toBeNull();
      expect(plan.suggested.basis).toMatch(/no history yet/i);
    } finally { await x.w.close(); }
  }, 90_000);

  it('says not enough history yet when approvals span fewer days than the configured minimum', async () => {
    const x = await world({ ACC_AGILE_ITERATIONS_ENABLED: '1', ACC_AGILE_SUGGEST_MIN_DAYS: '5' });
    try {
      for (let n = 0; n < 3; n++) {
        const c = await x.w.add(`recent-${n}`);
        await seed.run(x.w, c, { cost: 1 });
        await seed.done(x.w, c, new Date(Date.now() - 0.5 * DAY).toISOString());
      }
      const plan = await x.plan(await x.make());
      expect(plan.suggested).toMatchObject({ reviews: 0, usd: null });
      expect(plan.suggested.basis).toMatch(/not enough history yet/i);
    } finally { await x.w.close(); }
  }, 90_000);
});

describe('a session cannot create, commit or close (AC-12)', () => {
  it('answers 403 to an agent on every iteration route and keeps the writes out of an agent grant', async () => {
    const x = await world();
    try {
      const it = await x.make();
      const as = (credential: unknown) => {
        const app = new Hono();
        app.use('*', async (c, next) => { (c as Context).set(CREDENTIAL_KEY, credential); await next(); });
        app.use('*', authorise(routeAccess, new LocalIdentity(), new OwnerAuthoriser(), (n) => x.w.app.services.audit.record(n)));
        const { agile } = x.w.app.services;
        const known = () => {};
        app.route('/', agileRoutes({ reader: x.w.app.services.board.reader, specs: {} as never, capacity: {} as never, settings: agile.settings, known }));
        app.route('/', estimateRoutes({ estimates: agile.estimates, audit: () => {}, known, basisChars: 100 }));
        app.route('/', iterationRoutes({ iterations: agile.iterations, known }));
        return app;
      };
      const calls: [string, string, unknown?][] = [
        ['', 'GET'], ['', 'POST', { name: 'x' }], [`/${it.id}`, 'PATCH', { version: 1 }], [`/${it.id}/plan`, 'GET'], [`/${it.id}/carry-over`, 'GET'], [`/${it.id}/commit`, 'POST', {}], [`/${it.id}/close`, 'POST', {}],
      ];
      for (const [p, method, body] of calls) {
        const res = await as({ kind: 'session', sessionId: 's-agent' }).request(`/api/projects/${x.w.projectId}/work/iterations${p}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
        expect(res.status, `${method} ${p}`).toBe(403);
      }
      expect((await x.reload(it)).state).toBe('planned');
      for (const key of Object.keys(agileAccess).filter((k) => k.includes('/iterations'))) expect(agileAccess[key]).not.toBe('public');
      const declared = Object.keys(agileAccess);
      for (const r of as({ kind: 'owner' }).routes.filter((route) => route.method !== 'ALL' && route.path.includes('/work/'))) expect(declared, `${r.method} ${r.path}`).toContain(`${r.method} ${r.path}`);
    } finally { await x.w.close(); }
  }, 90_000);
});
