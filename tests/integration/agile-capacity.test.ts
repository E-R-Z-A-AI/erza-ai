import { describe, expect, it } from 'vitest';
import type { ReviewQueue } from '../../contracts/agile.ts';
import type { AuditRow, Project, SessionRecord } from '../../contracts/api.ts';
import type { BoardActivity, BoardCard, BoardCardDetail, CardStartPlan, ReadyPlan } from '../../contracts/board.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const provider = scriptedProvider('claude', async (ctx) => { ctx.emit({ kind: 'result', ok: true, subtype: 'success', turns: 1, text: 'done' }); });

async function world(env: Record<string, string> = {}) {
  const app = makeApp(env, [provider]);
  const projectId = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: tempDir('capacity') } })).body.project.id;
  const base = `/api/projects/${projectId}`;
  const call = <T = Record<string, unknown>>(p: string, method = 'GET', body?: unknown) => app.json<T & { error?: string; code?: string }>(`${base}${p}`, { method, body });
  const add = async (title: string, extra: Record<string, unknown> = {}) => (await call<{ card: BoardCard }>('/board/cards', 'POST', { title, ...extra })).body.card;
  const review = async (title: string) => { const c = await add(title); await call(`/board/cards/${c.id}/move`, 'POST', { status: 'in_review' }); return c; };
  const plan = (c: BoardCard, body: unknown = {}) => call<CardStartPlan>(`/board/cards/${c.id}/start-plan`, 'POST', body);
  const start = (c: BoardCard) => app.json<{ session: SessionRecord; error?: string; code?: string }>('/api/sessions', { method: 'POST', body: { projectId, provider: 'claude', prompt: 'work', cardId: c.id } });
  const queue = async () => (await call<ReviewQueue>('/work/review-queue')).body;
  const running = async (c: BoardCard, budgetUsd: number | null) => (await app.services.board.db.open()).run("UPDATE board_card SET status = 'in_progress', budget_usd = $2 WHERE id = $1", [c.id, budgetUsd]);
  return { app, projectId, call, add, review, plan, start, queue, running, close: () => app.services.databases.close() };
}

describe('the review limit refuses starts on the server', () => {
  it('refuses a plan and a session start at the limit, creates no session, and starts again after one is approved (AC-1, AC-2)', async () => {
    const w = await world({ ACC_AGILE_REVIEW_LIMIT: '2' });
    try {
      const first = await w.review('One');
      await w.review('Two');
      const third = await w.add('Three');
      const planned = await w.plan(third);
      expect(planned.status).toBe(409);
      expect(planned.body).toMatchObject({ code: 'review-full', error: expect.stringMatching(/review queue full \(2 of 2\)/i) });
      const started = await w.start(third);
      expect(started.status).toBe(409);
      expect(started.body.code).toBe('review-full');
      expect(w.app.sessions.list()).toEqual([]);
      expect((await w.queue()).count).toBe(2);

      expect((await w.call(`/board/cards/${first.id}/review/approve`, 'POST', {})).status).toBe(200);
      expect((await w.plan(third)).status).toBe(200);
      expect((await w.start(third)).status).toBe(201);
    } finally { await w.close(); }
  }, 90_000);

  it('starts only as many ready cards as the limit leaves and lists the rest as skipped (AC-4)', async () => {
    const w = await world({ ACC_AGILE_REVIEW_LIMIT: '3' });
    try {
      await w.review('Waiting');
      for (const t of ['a', 'b', 'c', 'd', 'e']) await w.add(t);
      const ready = (await w.call<ReadyPlan>('/board/start-ready')).body;
      expect(ready.start).toHaveLength(2);
      expect(ready.skipped).toHaveLength(3);
      expect(ready.skipped.every((s) => /review queue full/i.test(s.reason))).toBe(true);
    } finally { await w.close(); }
  }, 90_000);

  it('lets the person start anyway with a reason, once, audited and logged; and nothing else gets through (AC-5, AC-6)', async () => {
    const w = await world({ ACC_AGILE_REVIEW_LIMIT: '1' });
    try {
      await w.review('Waiting');
      const card = await w.add('Urgent');
      const other = await w.add('Other');
      expect((await w.plan(card, { override: {} })).status).toBe(400);
      expect((await w.plan(card, { override: { reason: '   ' } })).status).toBe(400);
      expect((await w.plan(card)).status).toBe(409);

      expect((await w.plan(card, { override: { reason: 'Customer is waiting' } })).status).toBe(200);
      const detail = (await w.call<BoardCardDetail>(`/board/cards/${card.id}`)).body;
      expect(detail.activity.find((a: BoardActivity) => a.data.field === 'start-override')).toMatchObject({ data: { code: 'review-full', reason: 'Customer is waiting' } });
      const audit = w.app.services.audit.snapshot({ area: 'agile' }).rows as AuditRow[];
      expect(audit).toEqual([expect.objectContaining({ action: 'limit overridden', actor: 'person' })]);

      expect((await w.start(other)).status).toBe(409);
      expect((await w.start(card)).status).toBe(201);
      const again = await w.add('Again');
      expect((await w.start(again)).status).toBe(409);
      expect((await w.start({ ...card, id: 'nope' } as BoardCard)).status).toBe(404);
    } finally { await w.close(); }
  }, 90_000);

  it('refuses on the money in flight, and reports it as unknown when a running card has no budget (AC-7)', async () => {
    const w = await world({ ACC_AGILE_INFLIGHT_USD_LIMIT: '10', ACC_AGILE_REVIEW_LIMIT: '0' });
    try {
      await w.running(await w.add('Run one'), 6);
      await w.running(await w.add('Run two'), 6);
      const next = await w.add('Next');
      expect((await w.queue()).inFlightUsd).toBe(12);
      const refused = await w.plan(next);
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('spend-full');
      await w.running(await w.add('No budget'), null);
      const q = await w.queue();
      expect(q.inFlightUsd).toBeNull();
      expect(q.inFlightLimitUsd).toBe(10);
      expect((await w.plan(next)).status).toBe(200);
    } finally { await w.close(); }
  }, 90_000);

  it('does not count or refuse an epic, and reports the queue with its limit (AC-10 server side)', async () => {
    const w = await world();
    try {
      await w.add('Goal', { kind: 'epic' });
      await w.review('Waiting');
      const q = await w.queue();
      expect(q).toMatchObject({ count: 1, limit: 5, inFlightUsd: 0, inFlightLimitUsd: null });
      expect(q.items[0]).toMatchObject({ kind: 'in-review', stale: false });
    } finally { await w.close(); }
  }, 90_000);
});
