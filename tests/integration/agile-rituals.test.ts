import { describe, expect, it, vi } from 'vitest';
import type { Digest, IterationReview, RetroResponse } from '../../contracts/rituals.ts';
import type { ReviewQueue } from '../../contracts/agile.ts';
import type { Iteration } from '../../contracts/iterations.ts';
import type { Velocity } from '../../contracts/estimate.ts';
import { fieldsFromV1 } from '../../server/src/features/personas/legacy.ts';
import { seed, workPath } from '../support/agile.ts';
import { boardWorld } from '../support/board.ts';
import { waitFor } from '../support/app.ts';

const HOUR = 3_600_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function world(env: Record<string, string> = { ACC_AGILE_ITERATIONS_ENABLED: '1' }) {
  env = { ACC_AGILE_DIGEST_ENABLED: '1', ACC_APPROVAL_CHANNEL_NOTICE_KINDS: '', ...env };
  const w = boardWorld(env);
  const rituals = w.app.services.rituals.service;
  const notes = (prefix: string) => w.app.services.inboxNotes.items().filter((n) => n.projectId === w.projectId && n.title.startsWith(prefix));
  const work = (p: string, method = 'GET', body?: unknown) => w.call<any>(workPath(w, p), method, body);
  const touch = async (cardId: string, hoursAgo: number) => { await (await w.app.services.board.db.open()).run('UPDATE board_card SET updated_at = $2 WHERE id = $1', [cardId, new Date(Date.now() - hoursAgo * HOUR).toISOString()]); };
  const review = async (title: string, extra: Record<string, unknown> = {}) => {
    const c = await w.add(title, extra);
    await w.call(`/cards/${c.id}/move`, 'POST', { status: 'in_review' });
    return c;
  };
  return { w, rituals, notes, work, touch, review };
}

describe('the daily digest posts only when something changed (AC-2, AC-3, AC-4)', () => {
  it('posts once, stays silent when nothing changed, and posts again for one new run', async () => {
    const x = await world();
    try {
      await x.review('Round totals');
      expect((await x.rituals.postDigest(x.w.projectId)).posted).toBe(true);
      expect(x.notes('Daily digest')).toHaveLength(1);
      expect((await x.rituals.postDigest(x.w.projectId)).posted).toBe(false);
      expect(x.notes('Daily digest')).toHaveLength(1);

      await sleep(15);
      const other = await x.w.add('Receipt');
      const now = Date.now();
      await seed.run(x.w, other, { cost: 0.5, start: new Date(now - 1_000).toISOString(), end: new Date(now).toISOString() });
      await sleep(15);
      const second = await x.rituals.postDigest(x.w.projectId);
      expect(second.posted).toBe(true);
      expect(second.text).toContain('Receipt: 1 run finished');
      expect(x.notes('Daily digest')).toHaveLength(2);
      expect((await x.rituals.postDigest(x.w.projectId)).posted).toBe(false);
    } finally { await x.w.close(); }
  }, 90_000);

  it('is silent on a day with nothing to say', async () => {
    const x = await world();
    try {
      expect((await x.rituals.postDigest(x.w.projectId)).posted).toBe(false);
      expect(x.notes('Daily digest')).toHaveLength(0);
    } finally { await x.w.close(); }
  }, 90_000);

  it('still posts when a card waited past the stale limit, though nothing else changed (AC-3)', async () => {
    const x = await world({ ACC_AGILE_ITERATIONS_ENABLED: '1', ACC_AGILE_STALE_REVIEW_HOURS: '1' });
    try {
      const c = await x.review('Waiting long');
      await x.touch(c.id, 3);
      expect((await x.rituals.postDigest(x.w.projectId)).posted).toBe(true);
      const again = await x.rituals.postDigest(x.w.projectId);
      expect(again.posted).toBe(true);
      expect(again.text).toContain('waiting over 1 hour');
      expect(x.notes('Daily digest')).toHaveLength(2);
    } finally { await x.w.close(); }
  }, 90_000);

  it('lists in Waits on you the same cards as the review queue (AC-4)', async () => {
    const x = await world();
    try {
      const a = await x.review('First');
      await sleep(5);
      const b = await x.review('Second');
      const queue = (await x.work('/review-queue')).body as ReviewQueue;
      const digest = (await x.work('/digest')).body as Digest;
      const waits = digest.sections.find((s) => s.title === 'Waits on you')!.lines.map((l) => l.cardId);
      expect(waits).toEqual(queue.items.map((i) => i.cardId));
      expect(new Set(waits)).toEqual(new Set([a.id, b.id]));
      expect(x.notes('Daily digest')).toHaveLength(0);
    } finally { await x.w.close(); }
  }, 90_000);
});

describe('delivery (AC-5)', () => {
  function chat(x: Awaited<ReturnType<typeof world>>) {
    const sent: string[] = [];
    const channel = x.w.app.services.approvalChannels.channel;
    channel.ready = async () => true;
    channel.notice = async (text: string) => { sent.push(text); };
    return sent;
  }

  it('creates only the Inbox note while chat is off', async () => {
    const x = await world();
    try {
      const sent = chat(x);
      await x.review('Round totals');
      await x.rituals.postDigest(x.w.projectId);
      expect(x.notes('Daily digest')).toHaveLength(1);
      expect(sent).toEqual([]);
    } finally { await x.w.close(); }
  }, 90_000);

  it('sends titles and counts, never description or comment text, when chat is on and linked', async () => {
    const x = await world();
    try {
      const sent = chat(x);
      expect((await x.work('/rituals', 'PUT', { digest: { channels: true } })).status).toBe(200);
      const c = await x.review('Round totals', { description: 'SECRET-DESCRIPTION-TEXT' });
      await x.w.call(`/cards/${c.id}/comments`, 'POST', { text: 'SECRET-COMMENT-TEXT' });
      await x.rituals.postDigest(x.w.projectId);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toContain('Round totals');
      expect(sent[0]).not.toMatch(/SECRET/);
      expect(x.notes('Daily digest')[0].detail).not.toMatch(/SECRET/);
    } finally { await x.w.close(); }
  }, 90_000);

  it('caps a note at the Inbox limit, whatever a title holds (AC-11)', async () => {
    const x = await world({ ACC_AGILE_ITERATIONS_ENABLED: '1', ACC_INBOX_NOTE_CHARS: '300' });
    try {
      for (let i = 0; i < 12; i++) await x.review(`Card with a fairly long title number ${i}`);
      await x.rituals.postDigest(x.w.projectId);
      expect(x.notes('Daily digest')[0].detail.length).toBeLessThanOrEqual(303);
    } finally { await x.w.close(); }
  }, 90_000);

  it('creates each project digest schedule once on the tick, only when it has cards, and a schedule deleted by hand stays deleted', async () => {
    const x = await world();
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const tick = () => x.w.app.services.rituals.service.tick();
      const mine = () => x.w.app.services.schedules.store.list().filter((s) => s.projectId === x.w.projectId && s.job === 'agile-digest');
      await tick();
      expect(mine()).toHaveLength(0);
      await x.w.add('First card');
      await tick();
      expect(mine()).toHaveLength(0);
      // A project without a schedule is read again only after the recheck interval.
      vi.setSystemTime(Date.now() + x.w.app.config.agileRitualCheckMs + 1);
      await tick(); await tick();
      expect(mine()).toHaveLength(1);
      expect(mine()[0]).toMatchObject({ enabled: true, cadence: { kind: 'daily', at: '09:00' } });
      x.w.app.services.schedules.store.remove(mine()[0].id);
      await tick();
      expect(mine()).toHaveLength(0);
    } finally { vi.useRealTimers(); await x.w.close(); }
  }, 90_000);

  it('keeps the settings, validates the hour and keeps one trusted digest schedule at that hour', async () => {
    const x = await world();
    try {
      expect((await x.work('/rituals')).body).toEqual({ digest: { enabled: true, hour: 9, channels: false }, review: { enabled: true }, retro: { enabled: true } });
      expect((await x.work('/rituals', 'PUT', { digest: { hour: 24 } })).status).toBe(400);
      expect((await x.work('/rituals', 'PUT', { digest: { hour: 7 } })).body.digest.hour).toBe(7);
      await x.work('/rituals', 'PUT', { digest: { hour: 8 } });
      const mine = x.w.app.services.schedules.store.list().filter((s) => s.projectId === x.w.projectId && s.job === 'agile-digest');
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ enabled: true, cadence: { kind: 'daily', at: '08:00' }, providerId: '', mode: '', connections: [] });
      expect(mine[0].trust).not.toBeNull();
    } finally { await x.w.close(); }
  }, 90_000);
});

describe('the iteration end (AC-6, AC-7, AC-9)', () => {
  async function ended(x: Awaited<ReturnType<typeof world>>) {
    const done = await x.w.add('Finished');
    const waiting = await x.review('Waiting');
    const idle = await x.w.add('Not started');
    const start = Date.now() - 3 * HOUR;
    await x.work('/cards/' + done.id + '/estimate', 'PUT', { usd: 1, reviewRounds: 1 });
    await seed.run(x.w, done, { cost: 2, start: new Date(start + 600_000).toISOString(), end: new Date(start + 1_200_000).toISOString() });
    await seed.done(x.w, done, new Date(start + 2 * HOUR / 2).toISOString());
    const made = (await x.work('/iterations', 'POST', { name: 'Sprint one', goal: 'Ship it', startsAt: new Date(start).toISOString(), endsAt: new Date(Date.now() - HOUR).toISOString() })).body.iteration as Iteration;
    await x.work(`/iterations/${made.id}`, 'PATCH', { version: made.version, cardIds: [done.id, waiting.id], capacity: { reviews: 4, usd: 10 } });
    await x.work(`/iterations/${made.id}/commit`, 'POST', {});
    await (await x.w.app.services.agile.db.open()).run('UPDATE agile_iteration SET committed_at = $2 WHERE id = $1', [made.id, new Date(start).toISOString()]);
    await x.w.app.services.agile.tick();
    return { it: made, done, waiting, idle };
  }

  it('posts one review and one retro, and a replayed event posts nothing (AC-6)', async () => {
    const x = await world();
    try {
      const { it } = await ended(x);
      await waitFor(async () => x.notes('Retro').length === 1 && x.notes('Round review').length === 1);
      x.w.app.services.events.emit({ name: 'iteration-ended', projectId: x.w.projectId, iterationId: it.id });
      await sleep(300);
      expect(x.notes('Round review')).toHaveLength(1);
      expect(x.notes('Retro')).toHaveLength(1);
      expect(x.notes('Round review')[0].detail).toContain('Committed 2, approved 1');
    } finally { await x.w.close(); }
  }, 90_000);

  it('matches the velocity of the same window (AC-7)', async () => {
    const x = await world();
    try {
      const { it } = await ended(x);
      await waitFor(async () => x.notes('Round review').length === 1);
      const review = (await x.work(`/iterations/${it.id}/review`)).body as IterationReview;
      const velocity = (await x.work('/velocity?windowDays=1')).body as Velocity;
      expect(review.approved).toBe(velocity.cardsApproved);
      expect(review.reviews.done).toBe(velocity.reviewsDone);
      expect(review.reviews.medianWaitMinutes).toBe(velocity.medianReviewWaitMinutes);
      expect(review.estimate.medianAccuracy).toBe(velocity.medianAccuracy);
      expect(review.usd).toMatchObject({ spent: 2, capacity: 10 });
    } finally { await x.w.close(); }
  }, 90_000);

  it('turns a try-next line into an open improvement proposal only when asked, and applies nothing (AC-9)', async () => {
    const x = await world();
    try {
      const { it } = await ended(x);
      await waitFor(async () => x.notes('Retro').length === 1);
      const persona = x.w.app.services.personas.create(fieldsFromV1({ name: 'Writer', instructions: 'Be wordy.', instructionsFile: null, profileId: 'cheap', denies: [], budgetUsdPerMonth: null, next: null }));
      const { proposal } = (await x.work(`/iterations/${it.id}/retro`)).body as RetroResponse;
      expect(await x.w.app.services.improvement.list()).toEqual([]);
      const line = proposal.tryNext[0];
      expect(line).toBeTruthy();
      const target = { kind: 'persona-instructions', personaId: persona.id };
      expect((await x.work(`/iterations/${it.id}/retro/proposals`, 'POST', { line: 'Something else', target })).status).toBe(400);
      const made = await x.work(`/iterations/${it.id}/retro/proposals`, 'POST', { line, target });
      expect(made.status).toBe(201);
      const proposals = await x.w.app.services.improvement.list();
      expect(proposals).toMatchObject([{ id: made.body.id, state: 'open', reason: expect.stringContaining('retro') }]);
      expect(proposals[0].after).toContain(line);
      expect(x.w.app.services.personas.get(persona.id)!.instructions).toBe('Be wordy.');
    } finally { await x.w.close(); }
  }, 90_000);

  it('posts nothing for a project with iterations off', async () => {
    const x = await world({});
    try {
      expect((await x.work('/iterations/any/review')).status).toBe(404);
      x.w.app.services.events.emit({ name: 'iteration-ended', projectId: x.w.projectId, iterationId: 'any' });
      await sleep(200);
      expect(x.notes('Round review')).toHaveLength(0);
    } finally { await x.w.close(); }
  }, 90_000);
});
