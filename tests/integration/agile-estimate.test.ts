import { Hono, type Context } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AuditRow } from '../../contracts/api.ts';
import type { BoardCard, BoardCardDetail } from '../../contracts/board.ts';
import type { CardCostsResponse, EstimateResponse, ProposeResponse, Velocity } from '../../contracts/estimate.ts';
import { authorise, LocalIdentity, OwnerAuthoriser } from '../../server/src/features/access/index.ts';
import { agileAccess, agileRoutes, estimateRoutes } from '../../server/src/features/agile/index.ts';
import { routeAccess } from '../../server/src/route-access.ts';
import { CREDENTIAL_KEY } from '../../server/src/shared/security.ts';
import { boardWorld } from '../support/board.ts';
import { seed, workPath } from '../support/agile.ts';

const HOUR = 3_600_000;
const ago = (h: number) => new Date(Date.now() - h * HOUR).toISOString();

describe('estimates and actuals on the server', () => {
  it('sets a default budget from the estimate and never replaces a typed one (AC-3)', async () => {
    const w = boardWorld();
    try {
      const plain = await w.add('No budget yet');
      const typed = await w.add('Typed budget', { budgetUsd: 10 });
      expect((await w.call(workPath(w, `/cards/${plain.id}/estimate`), 'PUT', { usd: 2 })).status).toBe(200);
      expect((await w.call<{ card: BoardCard }>(`/cards/${plain.id}`)).body.card.budgetUsd).toBe(3);
      await w.call(workPath(w, `/cards/${typed.id}/estimate`), 'PUT', { usd: 2 });
      expect((await w.call<{ card: BoardCard }>(`/cards/${typed.id}`)).body.card.budgetUsd).toBe(10);
      await w.call(workPath(w, `/cards/${plain.id}/estimate`), 'PUT', { usd: 8 });
      expect((await w.call<{ card: BoardCard }>(`/cards/${plain.id}`)).body.card.budgetUsd).toBe(3);
    } finally { await w.close(); }
  }, 90_000);

  it('reads the actual from runs: dollars, the run with no cost, no exact ratio (AC-4)', async () => {
    const w = boardWorld();
    try {
      const card = await w.add('Priced');
      await w.call(workPath(w, `/cards/${card.id}/estimate`), 'PUT', { usd: 2, reviewRounds: 2 });
      for (const cost of [1, null, 2]) await seed.run(w, card, { cost });
      const { estimate, actual } = (await w.call<EstimateResponse>(workPath(w, `/cards/${card.id}/estimate`))).body;
      expect(estimate).toMatchObject({ usd: 2, reviewRounds: 2, by: 'person' });
      expect(actual).toMatchObject({ usd: 3, unknownRuns: 1, accuracy: { usdRatio: null } });
    } finally { await w.close(); }
  }, 90_000);

  it('keeps the old value in the card activity, audits the change and refuses nonsense', async () => {
    const w = boardWorld();
    try {
      const card = await w.add('Edited');
      const put = (body: unknown) => w.call(workPath(w, `/cards/${card.id}/estimate`), 'PUT', body);
      await put({ usd: 1 });
      await put({ usd: 4 });
      const detail = (await w.call<{ activity: { kind: string; data: Record<string, unknown> }[] }>(`/cards/${card.id}`)).body;
      expect(detail.activity.filter((a) => a.data.field === 'estimate').map((a) => `${a.data.from}>${a.data.to}`).sort()).toEqual(['1>4', 'null>1']);
      expect((w.app.services.audit.snapshot({ area: 'agile' }).rows as AuditRow[]).filter((r) => r.action === 'estimate set')).toHaveLength(2);
      for (const bad of [{ usd: -1 }, { usd: 'a lot' }, { usd: 1, reviewRounds: 0 }, { usd: 1, minutes: -2 }, {}]) expect((await put(bad)).status, JSON.stringify(bad)).toBe(400);
      expect((await w.call(workPath(w, '/cards/nope/estimate'))).status).toBe(404);
    } finally { await w.close(); }
  }, 90_000);

  it('proposes from history with no model call, and says so plainly when it has nothing', async () => {
    const w = boardWorld();
    try {
      const fresh = await w.add('New');
      const none = (await w.call<ProposeResponse>(workPath(w, `/cards/${fresh.id}/estimate/propose`), 'POST', {})).body;
      expect(none.proposal).toBeNull();
      expect(none.reason).toMatch(/type one/i);
      for (const [i, cost] of [1, 2, 3].entries()) {
        const c = await w.add(`Done ${i}`);
        await seed.run(w, c, { cost });
        await seed.done(w, c, ago(1));
      }
      const got = (await w.call<ProposeResponse>(workPath(w, `/cards/${fresh.id}/estimate/propose`), 'POST', {})).body;
      expect(got.proposal).toMatchObject({ usd: 2, by: 'history' });
      expect((w.app.services.audit.snapshot({ area: 'agile' }).rows as AuditRow[]).filter((r) => r.action === 'estimate proposed')).toHaveLength(2);
    } finally { await w.close(); }
  }, 90_000);

  it('ignores approved cards that never ran: no $0 proposal, no $0 budget', async () => {
    const w = boardWorld();
    try {
      for (let i = 0; i < 3; i++) await seed.done(w, await w.add(`Never ran ${i}`), ago(1));
      const fresh = await w.add('New');
      const none = (await w.call<ProposeResponse>(workPath(w, `/cards/${fresh.id}/estimate/propose`), 'POST', {})).body;
      expect(none.proposal).toBeNull();
      expect(none.reason).toMatch(/unknown/i);
      await w.call(workPath(w, `/cards/${fresh.id}/estimate`), 'PUT', { usd: 0 });
      expect((await w.call<BoardCardDetail>(`/cards/${fresh.id}`)).body.card.budgetUsd).toBeNull();
    } finally { await w.close(); }
  }, 90_000);

  it('words an estimate set from a proposal as coming from a history proposal', async () => {
    const w = boardWorld();
    try {
      const c = await w.add('Set');
      const put = (await w.call<{ estimate: { basis: string } }>(workPath(w, `/cards/${c.id}/estimate`), 'PUT', { usd: 2, from: 'Median of 3 approved cards.' })).body;
      expect(put.estimate.basis).toBe('Set by you from a history proposal. Median of 3 approved cards.');
    } finally { await w.close(); }
  }, 90_000);

  it('lists the estimate and cost of every card in one read, an unknown cost staying unknown, epics left out', async () => {
    const w = boardWorld();
    try {
      const priced = await w.add('Priced');
      const unknown = await w.add('No cost reported');
      const bare = await w.add('Bare');
      await w.add('A big job', { kind: 'epic' });
      await w.call(workPath(w, `/cards/${priced.id}/estimate`), 'PUT', { usd: 2, reviewRounds: 2 });
      await seed.run(w, priced, { cost: 1.25 });
      await seed.run(w, unknown, { cost: null });
      const { cards } = (await w.call<CardCostsResponse>(workPath(w, '/estimates'))).body;
      expect(cards).toHaveLength(3);
      const by = new Map(cards.map((c) => [c.cardId, c]));
      expect(by.get(priced.id)).toMatchObject({ estimateUsd: 2, reviewRounds: 2, actualUsd: 1.25, unknownRuns: 0 });
      expect(by.get(unknown.id)).toMatchObject({ estimateUsd: null, actualUsd: 0, unknownRuns: 1 });
      expect(by.get(bare.id)).toMatchObject({ estimateUsd: null, reviewRounds: null, actualUsd: 0 });
    } finally { await w.close(); }
  }, 90_000);

  it('reports velocity of approved cards only', async () => {
    const w = boardWorld();
    try {
      const approved = await w.add('Approved');
      const waiting = await w.add('Waiting');
      await seed.run(w, approved, { cost: 1.5 });
      await seed.done(w, approved, ago(1));
      await seed.run(w, waiting, { cost: 4 });
      await w.call(`/cards/${waiting.id}/move`, 'POST', { status: 'in_review' });
      const v = (await w.call<Velocity>(workPath(w, '/velocity?windowDays=7'))).body;
      expect(v).toMatchObject({ cardsApproved: 1, usdApproved: 1.5 });
      expect((await w.call(workPath(w, '/velocity?windowDays=0'))).status).toBe(400);
    } finally { await w.close(); }
  }, 90_000);
});

describe('a session cannot reach the estimate routes (AC-9)', () => {
  it('answers 403 to an agent on every one and keeps every agile action out of an agent grant', async () => {
    const w = boardWorld();
    try {
      const card = await w.add('Private');
      const as = (credential: unknown) => {
        const app = new Hono();
        app.use('*', async (c, next) => { (c as Context).set(CREDENTIAL_KEY, credential); await next(); });
        app.use('*', authorise(routeAccess, new LocalIdentity(), new OwnerAuthoriser(), (n) => w.app.services.audit.record(n)));
        const { agile } = w.app.services;
        const known = () => {};
        app.route('/', agileRoutes({ reader: w.app.services.board.reader, specs: {} as never, capacity: {} as never, settings: agile.settings, known }));
        app.route('/', estimateRoutes({ estimates: agile.estimates, audit: () => {}, known, basisChars: 100 }));
        return app;
      };
      const calls: [string, string, unknown?][] = [
        [`/cards/${card.id}/estimate`, 'GET'], [`/cards/${card.id}/estimate`, 'PUT', { usd: 1 }], [`/cards/${card.id}/estimate/propose`, 'POST', {}], ['/velocity', 'GET'], ['/estimates', 'GET'], ['/settings', 'GET'],
      ];
      for (const [p, method, body] of calls) {
        const res = await as({ kind: 'session', sessionId: 's-agent' }).request(`/api/projects/${w.projectId}/work${p}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
        expect(res.status, `${method} ${p}`).toBe(403);
      }
      expect((await as({ kind: 'owner' }).request(`/api/projects/${w.projectId}/work/velocity`)).status).toBe(200);
      const authoriser = new OwnerAuthoriser();
      for (const row of Object.values(agileAccess)) {
        if (row === 'public') throw new Error('an agile route must not be public');
        expect(authoriser.can({ id: 's', kind: 'agent', instance: 'local' }, row.action).allow, row.action).toBe(false);
      }
    } finally { await w.close(); }
  }, 90_000);
});
