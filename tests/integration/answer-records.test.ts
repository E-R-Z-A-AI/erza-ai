import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { AnswerSummary, PersonalAnswer } from '../../contracts/api.ts';
import { AnswerRecords } from '../../server/src/features/personal/index.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const MINUTE = 60_000;
const DAY = 86_400_000;
const limits = { evalAskedAgainMs: 10 * MINUTE, evalRecordDays: 90 };
const answer = (route: string, latencyMs: number) => ({ route, latencyMs, tokens: null, sources: ['store'] });

// One Postgres is shared by every case, so each case keeps its own scope.
async function records() {
  const databases = new DatabaseProviders({ dataDir: tempDir('answer-records'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
  const who = { actorId: 'owner', scopeId: `scope-${randomUUID()}` };
  return { store: new AnswerRecords(databases, limits), who, close: () => databases.close() };
}

describe('answer records (spec 07, AC-5)', () => {
  it('keeps what an answer cost by route, takes a mark from its owner only, and keeps no question text', async () => {
    const r = await records();
    try {
      const now = Date.now();
      const a = await r.store.record('What is waiting for me?', answer('status', 40), r.who, now);
      const b = await r.store.record('Which projects use react', answer('cross-project', 90), r.who, now + 1);
      expect(await r.store.mark(a, 'useful', r.who)).toBe(true);
      expect(await r.store.mark(b, 'wasted', { ...r.who, scopeId: 'another-scope' })).toBe(false);
      expect(await r.store.mark(b, 'bogus' as never, r.who)).toBe(false);
      const summary = await r.store.summary(r.who);
      expect(summary).toMatchObject({ answers: 2, unmarked: 1, askedAgain: 0, askedAgainWindowMs: limits.evalAskedAgainMs });
      expect(summary.routes).toEqual([
        { route: 'cross-project', answers: 1, medianLatencyMs: 90, marked: { useful: 0, partly: 0, wasted: 0 }, askedAgain: 0 },
        { route: 'status', answers: 1, medianLatencyMs: 40, marked: { useful: 1, partly: 0, wasted: 0 }, askedAgain: 0 },
      ]);
      expect(JSON.stringify(await r.store.list(r.who))).not.toMatch(/waiting|react/i);
    } finally { await r.close(); }
  });

  it('counts the same question asked again inside the window, not after it', async () => {
    const r = await records();
    try {
      const now = Date.now();
      const first = await r.store.record('What is waiting for me?', answer('status', 10), r.who, now);
      await r.store.record('  what is WAITING for me? ', answer('status', 10), r.who, now + 3 * MINUTE);
      await r.store.record('What is waiting for me?', answer('status', 10), r.who, now + 3 * MINUTE + 30 * MINUTE);
      const rows = await r.store.list(r.who);
      expect(rows.find((x) => x.id === first)?.askedAgainWithinMs).toBe(3 * MINUTE);
      expect(rows.filter((x) => x.askedAgainWithinMs !== null)).toHaveLength(1);
      expect((await r.store.summary(r.who)).askedAgain).toBe(1);
    } finally { await r.close(); }
  });

  it('forgets records older than the retention', async () => {
    const r = await records();
    try {
      const now = Date.now();
      await r.store.record('old question', answer('status', 10), r.who, now - 100 * DAY);
      await r.store.record('new question', answer('status', 10), r.who, now);
      expect((await r.store.summary(r.who)).answers).toBe(1);
    } finally { await r.close(); }
  });

  it('is offered by the Personal answer route, which accepts a mark and reports the summary', async () => {
    const app = makeApp();
    try {
      const ask = async () => (await app.json<PersonalAnswer>('/api/personal/answer', { method: 'POST', body: { text: 'What is waiting for me?' } })).body;
      const first = await ask();
      expect(first.recordId).toBeTruthy();
      expect((await app.json(`/api/personal/answers/${first.recordId}/mark`, { method: 'POST', body: { mark: 'partly' } })).status).toBe(200);
      expect((await app.json(`/api/personal/answers/${first.recordId}/mark`, { method: 'POST', body: { mark: 'great' } })).status).toBe(400);
      expect((await app.json('/api/personal/answers/missing/mark', { method: 'POST', body: { mark: 'useful' } })).status).toBe(404);
      await ask();
      const summary = (await app.json<AnswerSummary>('/api/personal/answers/summary')).body;
      expect(summary).toMatchObject({ answers: 2, unmarked: 1, askedAgain: 1 });
      expect(summary.routes[0]).toMatchObject({ route: 'status', answers: 2, marked: { partly: 1 } });
    } finally { await app.services.databases.close(); }
  }, 60_000);
});
