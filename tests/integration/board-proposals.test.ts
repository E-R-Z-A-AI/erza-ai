import { describe, expect, it } from 'vitest';
import type { BoardCard } from '../../contracts/board.ts';
import type { BoardProposal, NewProposal } from '../../contracts/board-proposals.ts';
import type { InboxResponse } from '../../contracts/inbox.ts';
import { boardWorld, type BoardWorld } from '../support/board.ts';

const sink = (w: BoardWorld) => w.app.services.board.proposals.sink;
const propose = <K extends NewProposal['kind']>(w: BoardWorld, p: Omit<NewProposal<K>, 'projectId'>) => sink(w).propose({ ...p, projectId: w.projectId } as NewProposal<K>);
const card = async (w: BoardWorld, id: string) => (await w.call<{ card: BoardCard }>(`/cards/${id}`)).body.card;

describe('ERZA proposals on the board', () => {
  it('appear in the inbox and change nothing until the person applies them (AC-24, AC-26)', async () => {
    const w = boardWorld();
    try {
      const a = await w.add('first');
      const b = await w.add('second');
      const p = (await propose<'suggest-next'>(w, { cardId: b.id, kind: 'suggest-next', payload: { why: 'ready' }, reason: 'Card 2 next.', evidence: [], dedupeKey: `next:${b.id}`, basis: { cardVersion: b.version } }))!;
      expect(p.state).toBe('open');
      expect((await card(w, b.id)).position).toBeGreaterThan(a.position);
      const inbox = (await w.call<InboxResponse>('/api/inbox')).body.items.find((i) => i.id === `board-proposal:${p.id}`)!;
      expect(inbox).toMatchObject({ kind: 'proposal', projectId: w.projectId, open: { view: 'work', focus: `proposal:${p.id}` } });
      expect(inbox.action?.path).toContain(`/proposals/${p.id}/apply`);
      const applied = await w.call<{ proposal: BoardProposal; cards: BoardCard[] }>(`/proposals/${p.id}/apply`, 'POST', {});
      expect(applied.status).toBe(200);
      expect(applied.body.proposal.state).toBe('applied');
      expect((await card(w, b.id)).position).toBeLessThan(a.position);
      expect((await w.call(`/proposals/${p.id}/apply`, 'POST', {})).status).toBe(409);
    } finally { await w.close(); }
  }, 60_000);

  it('a dismissed key is not offered again, and the same key is open only once', async () => {
    const w = boardWorld();
    try {
      const c = await w.add('stuck one');
      const block = { cardId: c.id, kind: 'block' as const, payload: { reason: 'Nothing new for a while.', trigger: 'no-progress' as const }, reason: 'stuck', evidence: [], dedupeKey: `block:${c.id}:s1`, basis: { cardVersion: c.version } };
      const p = (await propose<'block'>(w, block))!;
      expect(await propose<'block'>(w, block)).toBeNull();
      expect((await w.call(`/proposals/${p.id}/dismiss`, 'POST', {})).status).toBe(200);
      expect(await propose<'block'>(w, block)).toBeNull();
      expect((await card(w, c.id)).status).toBe('todo');
      expect((await w.call<{ proposals: BoardProposal[] }>('/proposals?state=dismissed')).body.proposals.map((x) => x.id)).toEqual([p.id]);
    } finally { await w.close(); }
  }, 60_000);

  it('stops at the open limit and is silent while smart is off', async () => {
    const w = boardWorld({ ACC_BOARD_PROPOSAL_OPEN_MAX: '1' });
    try {
      const c = await w.add('x');
      const next = (key: string) => propose<'suggest-next'>(w, { cardId: c.id, kind: 'suggest-next', payload: { why: '' }, reason: 'r', evidence: [], dedupeKey: key, basis: { cardVersion: null } });
      expect(await next('a')).not.toBeNull();
      expect(await next('b')).toBeNull();
    } finally { await w.close(); }
    const off = boardWorld({ ACC_BOARD_SMART: '0' });
    try {
      const c = await off.add('x');
      expect(await propose<'suggest-next'>(off, { cardId: c.id, kind: 'suggest-next', payload: { why: '' }, reason: 'r', evidence: [], dedupeKey: 'k', basis: { cardVersion: null } })).toBeNull();
      expect((await off.call(`/cards/${c.id}/write`, 'POST', {})).status).toBe(409);
    } finally { await off.close(); }
  }, 60_000);

  it('leaves the open list once its card has changed, so a next-card hint for a card that moved on is not shown', async () => {
    const w = boardWorld();
    try {
      const c = await w.add('soon done');
      const p = (await propose<'suggest-next'>(w, { cardId: c.id, kind: 'suggest-next', payload: { why: 'ready' }, reason: 'r', evidence: [], dedupeKey: `next:${c.id}:${c.version}`, basis: { cardVersion: c.version } }))!;
      expect((await w.call(`/cards/${c.id}`, 'PATCH', { version: c.version, title: 'soon done, renamed' })).status).toBe(200);
      const open = (await w.call<{ proposals: BoardProposal[] }>('/proposals?state=open')).body.proposals;
      expect(open.map((x) => x.id)).not.toContain(p.id);
      expect((await w.call<{ proposals: BoardProposal[] }>('/proposals?state=stale')).body.proposals.map((x) => x.id)).toEqual([p.id]);
    } finally { await w.close(); }
  }, 60_000);

  it('refuses a stale proposal, a bad edit and an unknown id, writing nothing (AC-28)', async () => {
    const w = boardWorld();
    try {
      const c = await w.add('vague');
      const draft = { stage: 'draft' as const, description: 'Do the thing.', criteria: ['It works'] };
      const p = (await propose<'write-card'>(w, { cardId: c.id, kind: 'write-card', payload: draft, reason: 'r', evidence: [], dedupeKey: `w:${c.id}:1`, basis: { cardVersion: c.version } }))!;
      expect((await w.call(`/proposals/${p.id}/apply`, 'POST', { payload: { stage: 'draft', description: 'x', criteria: 'not a list' } })).status).toBe(400);
      expect((await w.call('/proposals/nope/apply', 'POST', {})).status).toBe(404);
      await w.call(`/cards/${c.id}`, 'PATCH', { version: c.version, title: 'vague, renamed' });
      expect((await w.call(`/proposals/${p.id}/apply`, 'POST', {})).status).toBe(409);
      expect((await w.call<{ proposals: BoardProposal[] }>('/proposals')).body.proposals[0].state).toBe('stale');
      expect((await card(w, c.id)).description).toBe('');
    } finally { await w.close(); }
  }, 60_000);

  it('applies a write-up with the person\'s edit, and a breakdown as cards that wait for the one before', async () => {
    const w = boardWorld();
    try {
      const c = await w.add('Login');
      const p = (await propose<'write-card'>(w, { cardId: c.id, kind: 'write-card', payload: { stage: 'draft', description: 'ERZA text', criteria: ['a'] }, reason: 'r', evidence: [], dedupeKey: 'w1', basis: { cardVersion: c.version } }))!;
      await w.call(`/proposals/${p.id}/apply`, 'POST', { payload: { stage: 'draft', description: 'My text', criteria: ['a', 'b'] } });
      const written = await card(w, c.id);
      expect(written.description).toBe('My text');
      expect(written.criteria.map((x) => [x.text, x.state])).toEqual([['a', 'open'], ['b', 'open']]);

      const cards = [{ title: 'one', description: '', criteria: ['c1'], files: ['src/a.ts'], dependsOn: [] }, { title: 'two', description: '', criteria: ['c2'], files: [], dependsOn: [0] }];
      const b = (await propose<'breakdown'>(w, { cardId: written.id, kind: 'breakdown', payload: { goal: 'g', cards, dropped: [] }, reason: 'r', evidence: [], dedupeKey: 'b1', basis: { cardVersion: written.version } }))!;
      const made = (await w.call<{ cards: BoardCard[] }>(`/proposals/${b.id}/apply`, 'POST', {})).body.cards;
      expect(made.map((x) => x.title)).toEqual(['one', 'two']);
      expect(made[1].blockedBy).toEqual([made[0].id]);
      expect(made.every((x) => x.parentId === written.id)).toBe(true);

      const bad = (await propose<'breakdown'>(w, { cardId: null, kind: 'breakdown', payload: { goal: 'g', cards: [{ ...cards[0], dependsOn: [1] }, cards[1]], dropped: [] }, reason: 'r', evidence: [], dedupeKey: 'b2', basis: { cardVersion: null } }))!;
      expect((await w.call(`/proposals/${bad.id}/apply`, 'POST', {})).status).toBe(400);
    } finally { await w.close(); }
  }, 60_000);

  it('refuses a smart action with a plain message while no profile is set (AC-30)', async () => {
    const w = boardWorld();
    try {
      const c = await w.add('x');
      const res = await w.call<{ error: string }>(`/cards/${c.id}/write`, 'POST', {});
      expect(res.status).toBe(409);
      expect(JSON.stringify(res.body)).toContain('ACC_BOARD_WRITER_PROFILE');
      expect((await w.call<{ proposals: BoardProposal[] }>('/proposals')).body.proposals).toEqual([]);
    } finally { await w.close(); }
  }, 60_000);

  it('suggests the next ready card once a card is done, and who fits it from past reviews only (AC-22, AC-23)', async () => {
    const w = boardWorld({ ACC_BOARD_FIT_MIN_REVIEWS: '1', ACC_BOARD_FIT_MIN_RATE: '0.5' });
    try {
      const done = await w.add('shipped', { labels: ['ui'], assignee: { kind: 'persona', personaId: 'builder' } });
      await w.add('later', { priority: 'low' });
      const next = await w.add('urgent one', { priority: 'urgent', labels: ['ui'] });
      const db = await w.app.services.databases.store('structured');
      await db.run('INSERT INTO board_run (session_id, card_id, assignee, started_at, seq) VALUES ($1, $2, $3, $4, 1)', ['s-old', done.id, JSON.stringify({ kind: 'persona', personaId: 'builder' }), new Date().toISOString()]);
      w.app.services.events.emit({ name: 'board-card-changed', projectId: w.projectId, cardId: done.id, status: 'done', by: 'person', entered: true });
      let proposals: BoardProposal[] = [];
      for (let i = 0; i < 50 && proposals.length < 2; i++) { await new Promise((r) => setTimeout(r, 100)); proposals = (await w.call<{ proposals: BoardProposal[] }>('/proposals')).body.proposals; }
      expect(proposals.map((p) => [p.kind, p.cardId]).sort()).toEqual([['suggest-agent', next.id], ['suggest-next', next.id]]);
      expect((await db.query<Record<string, unknown>>('SELECT * FROM board_agent_fit ORDER BY label')).map((r) => [r.assignee_key, r.label, r.approved])).toEqual([['persona:builder', '*', 1], ['persona:builder', 'ui', 1]]);
      expect((await card(w, next.id)).assignee).toBeNull();
    } finally { await w.close(); }
  }, 60_000);
});
