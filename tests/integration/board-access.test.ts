import { Hono, type Context } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { authorise, LocalIdentity, OwnerAuthoriser } from '../../server/src/features/access/index.ts';
import { boardAccess, boardRoutes, CardStarts, KitAuto, KitImport, legacyItemRoutes } from '../../server/src/features/board/index.ts';
import { routeAccess } from '../../server/src/route-access.ts';
import { CREDENTIAL_KEY } from '../../server/src/shared/security.ts';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { boardWorld, type BoardWorld } from '../support/board.ts';

const lane = (w: BoardWorld) => {
  const app = new Hono();
  const kit = { find: () => null, list: () => [] };
  const starts = new CardStarts({ board: w.app.services.board, config: w.app.config, kit, prefix: () => 'T', uncommitted: async () => 0, capacity: { check: async () => ({ ok: true }) }, audit: () => {}, passMs: 1_000 });
  app.route('/', boardRoutes({ board: w.app.services.board, config: w.app.config, audit: () => {}, kit, starts, checkSpec: () => {}, known: () => {}, auto: new KitAuto({ board: w.app.services.board, scope: PERSONAL_SCOPE, config: w.app.config, kit, audit: () => {}, imports: new KitImport(w.app.services.board.cards, w.app.services.board.db, kit, w.app.config), generation: () => null }), specGaps: () => [],
    smart: { smart: { model: { ask: async () => { throw new Error('no model in this test'); } }, profile: () => 'p', timeoutMs: 1_000, labelChars: 40 }, stepProblem: () => null } }));
  app.route('/', legacyItemRoutes({ board: w.app.services.board, config: w.app.config, audit: () => {}, view: () => w.app.registry.get(w.projectId)! }));
  return app;
};

describe('a session may not touch the board (AC-27)', () => {
  it('answers 403 to an agent on every card route, done included, and audits each denial', async () => {
    const w = boardWorld();
    try {
      const rows: AuditNote[] = [];
      const as = (credential: unknown) => {
        const app = new Hono();
        app.use('*', async (c, next) => { (c as Context).set(CREDENTIAL_KEY, credential); await next(); });
        app.use('*', authorise(routeAccess, new LocalIdentity(), new OwnerAuthoriser(), (n) => { rows.push(n); w.app.services.audit.record(n); }));
        app.route('/', lane(w));
        return app;
      };
      const card = await w.add('Private');
      const agent = as({ kind: 'session', sessionId: 's-agent' });
      const calls: [string, string, unknown?][] = [
        ['/board/cards', 'GET'], ['/board/cards', 'POST', { title: 'x' }], [`/board/cards/${card.id}`, 'GET'], [`/board/cards/${card.id}`, 'PATCH', { version: 1, title: 'x' }],
        [`/board/cards/${card.id}`, 'DELETE'], [`/board/cards/${card.id}/move`, 'POST', { status: 'in_review' }], [`/board/cards/${card.id}/comments`, 'POST', { text: 'x' }], [`/board/cards/${card.id}/done`, 'POST', {}],
        [`/board/cards/${card.id}/gate`, 'GET'], [`/board/cards/${card.id}/check`, 'POST', {}], [`/board/cards/${card.id}/review/approve`, 'POST', {}], [`/board/cards/${card.id}/criteria/x/waive`, 'PUT', { reason: 'x' }],
        [`/board/cards/${card.id}/start-plan`, 'POST', { override: { reason: 'x' } }],
        ['/board/proposals', 'GET'], ['/board/proposals/p1/apply', 'POST', {}], ['/board/proposals/p1/dismiss', 'POST', {}], ['/board/proposals/p1/answer', 'POST', { answers: [] }],
        [`/board/cards/${card.id}/write`, 'POST', {}], ['/board/breakdown', 'POST', { goal: 'x' }],
        ['/items', 'POST', { text: 'x' }], [`/items/${card.id}`, 'PATCH', { done: true }], [`/items/${card.id}`, 'DELETE'],
      ];
      for (const [path, method, body] of calls) {
        const res = await agent.request(`/api/projects/${w.projectId}${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
        expect(res.status, `${method} ${path}`).toBe(403);
      }
      expect(rows.filter((r) => r.outcome === 'denied' && r.actor === 'agent')).toHaveLength(calls.length);
      expect((await w.call<{ card: { status: string; title: string } }>(`/cards/${card.id}`)).body.card).toMatchObject({ status: 'todo', title: 'Private' });
      expect((await as({ kind: 'owner' }).request(`/api/projects/${w.projectId}/board/cards/${card.id}`)).status).toBe(200);
    } finally { await w.close(); }
  }, 90_000);

  it('declares every route of the lane, and no action of it is open to an agent', async () => {
    const w = boardWorld();
    try {
      const declared = Object.keys(boardAccess);
      for (const r of lane(w).routes.filter((x) => x.method !== 'ALL')) expect(declared, `${r.method} ${r.path}`).toContain(`${r.method} ${r.path}`);
      const authoriser = new OwnerAuthoriser();
      for (const row of Object.values(boardAccess)) {
        if (row === 'public') throw new Error('a board route must not be public');
        expect(authoriser.can({ id: 's', kind: 'agent', instance: 'local' }, row.action).allow, row.action).toBe(false);
        expect(authoriser.can({ id: 'k', kind: 'apikey', instance: 'local' }, row.action).allow, row.action).toBe(false);
      }
    } finally { await w.close(); }
  }, 90_000);

  it('answers 401 with no credential', async () => {
    const w = boardWorld();
    try { expect((await w.app.request(`${w.base}/cards`, { token: null })).status).toBe(401); } finally { await w.close(); }
  }, 90_000);
});
