import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DoneGate, GateResponse } from '../../contracts/agile.ts';
import type { EpicResponse } from '../../contracts/agile.ts';
import type { AuditRow } from '../../contracts/api.ts';
import type { BoardActivity, BoardCard, BoardCardDetail } from '../../contracts/board.ts';
import { boardWorld } from '../support/board.ts';

type World = ReturnType<typeof boardWorld>;
const review = async (w: World, extra: Record<string, unknown> = {}) => {
  const card = await w.add('Reviewed', extra);
  await w.call(`/cards/${card.id}/move`, 'POST', { status: 'in_review' });
  return card;
};
const approve = (w: World, card: BoardCard, body: unknown = {}) => w.call<{ error?: string; code?: string; card?: BoardCard }>(`/cards/${card.id}/review/approve`, 'POST', body);
const gateOf = async (w: World, card: BoardCard) => (await w.call<GateResponse>(`/cards/${card.id}/gate`)).body.gate;

describe('the done gate on the board', () => {
  it('lets a card with no machine check reach Approve and says so (AC-3)', async () => {
    const w = boardWorld();
    try {
      const card = await review(w);
      expect(await gateOf(w, card)).toMatchObject({ state: 'ready', notice: 'no machine check', reasons: [] });
      expect((await approve(w, card)).status).toBe(200);
      expect((await w.call<BoardCardDetail>(`/cards/${card.id}`)).body.card.status).toBe('done');
    } finally { await w.close(); }
  }, 90_000);

  it('turns the same card into needs-attention when a checker is required (AC-3)', async () => {
    const w = boardWorld({ ACC_AGILE_REQUIRE_CHECKER: '1' });
    try {
      const card = await review(w);
      const g = await gateOf(w, card);
      expect(g.state).toBe('needs-attention');
      expect(g.reasons).toEqual([expect.objectContaining({ source: 'checker', code: 'missing' })]);
    } finally { await w.close(); }
  }, 90_000);

  it('refuses a blocked card, asks for a reason when it needs attention, and audits an approval anyway (AC-4)', async () => {
    const w = boardWorld();
    try {
      const blocked = await review(w, { criteria: [{ text: 'Rounds to cents', state: 'unmet' }] });
      const refused = await approve(w, blocked, { anyway: { reason: 'just do it' } });
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('gate-blocked');

      const open = await review(w, { criteria: [{ text: 'Rounds to cents' }] });
      expect((await gateOf(w, open)).state).toBe('needs-attention');
      const noReason = await approve(w, open);
      expect(noReason.status).toBe(400);
      expect(noReason.body.code).toBe('needs-reason');
      expect((await approve(w, open, { anyway: { reason: '   ' } })).status).toBe(400);
      expect((await approve(w, open, { anyway: { reason: 'Checked by hand' } })).status).toBe(200);

      const detail = (await w.call<BoardCardDetail>(`/cards/${open.id}`)).body;
      expect(detail.card.status).toBe('done');
      const row = detail.activity.find((a: BoardActivity) => a.kind === 'review');
      expect(row).toMatchObject({ data: { anyway: true, reason: 'Checked by hand' } });
      const audit = w.app.services.audit.snapshot({ area: 'agile' }).rows as AuditRow[];
      expect(audit).toEqual([expect.objectContaining({ action: 'approved anyway', actor: 'person', projectId: w.projectId })]);
    } finally { await w.close(); }
  }, 90_000);

  it('puts the plain done route through the same gate for a card in review', async () => {
    const w = boardWorld();
    try {
      const done = (card: BoardCard, body: unknown = {}) => w.call<{ error?: string; code?: string; card?: BoardCard }>(`/cards/${card.id}/done`, 'POST', body);
      const blocked = await review(w, { criteria: [{ text: 'Rounds to cents', state: 'unmet' }] });
      expect((await done(blocked, { anyway: { reason: 'just do it' } })).body.code).toBe('gate-blocked');
      const open = await review(w, { criteria: [{ text: 'Rounds to cents' }] });
      const bare = await done(open);
      expect(bare.status).toBe(400);
      expect(bare.body.code).toBe('needs-reason');
      expect((await w.call<BoardCardDetail>(`/cards/${open.id}`)).body.card.status).toBe('in_review');
      expect((await done(open, { anyway: { reason: 'Checked by hand' } })).status).toBe(200);
      const detail = (await w.call<BoardCardDetail>(`/cards/${open.id}`)).body;
      expect(detail.card.status).toBe('done');
      expect(detail.activity.find((a: BoardActivity) => a.kind === 'review')).toMatchObject({ data: { anyway: true, reason: 'Checked by hand' } });
      expect((w.app.services.audit.snapshot({ area: 'agile' }).rows as AuditRow[]).map((r) => r.action)).toContain('approved anyway');
      const clean = await review(w);
      expect((await done(clean)).status).toBe(200);
    } finally { await w.close(); }
  }, 90_000);

  it('asks for confirmation before closing an epic with open cards, and keeps epics out of review', async () => {
    const w = boardWorld();
    try {
      const epic = await w.add('Big goal', { kind: 'epic' });
      await w.add('Open child', { parentId: epic.id });
      const closeEpic = (body: unknown = {}) => w.call<{ error?: string; code?: string }>(`/cards/${epic.id}/done`, 'POST', body);
      const refused = await closeEpic();
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('open-children');
      expect(refused.body.error).toMatch(/1 card is still open/);
      expect((await w.call(`/cards/${epic.id}/move`, 'POST', { status: 'in_review' })).status).toBe(409);
      expect((await closeEpic({ confirmOpen: true })).status).toBe(200);
      expect((w.app.services.audit.snapshot({}).rows as AuditRow[]).map((r) => r.action)).toContain('epic closed with open cards');
    } finally { await w.close(); }
  }, 90_000);

  it('refuses to approve a card that is not in review', async () => {
    const w = boardWorld();
    try { expect((await approve(w, await w.add('Still to do'))).status).toBe(409); } finally { await w.close(); }
  }, 90_000);

  it('waives a criterion only with a reason, keeps its state, and shows it on the card (AC-8)', async () => {
    const w = boardWorld();
    try {
      const card = await review(w, { criteria: [{ text: 'Out of scope today', state: 'unmet' }] });
      const crit = card.criteria[0];
      const waive = (body: unknown) => w.call<{ card: BoardCard }>(`/cards/${card.id}/criteria/${crit.id}/waive`, 'PUT', body);
      expect((await waive({})).status).toBe(400);
      expect((await waive({ reason: '  ' })).status).toBe(400);
      expect((await w.call(`/cards/${card.id}/criteria/nope/waive`, 'PUT', { reason: 'x' })).status).toBe(404);
      const waived = (await waive({ reason: 'Moved to the next release' })).body.card.criteria[0];
      expect(waived).toMatchObject({ state: 'unmet', waived: { reason: 'Moved to the next release' } });
      const again = (await w.call<BoardCardDetail>(`/cards/${card.id}`)).body.card;
      expect((await w.call(`/cards/${card.id}`, 'PATCH', { version: again.version, criteria: [{ id: crit.id, text: crit.text, state: 'unmet' }] })).status).toBe(200);
      expect((await w.call<BoardCardDetail>(`/cards/${card.id}`)).body.card.criteria[0].waived?.reason).toBe('Moved to the next release');
      expect((await gateOf(w, card)).state).toBe('ready');
    } finally { await w.close(); }
  }, 90_000);

  it('keeps the done-when line to one short line and the checker for cards that have one', async () => {
    const w = boardWorld({ ACC_AGILE_DONE_WHEN_CHARS: '20' });
    try {
      expect((await w.call('/cards', 'POST', { title: 'x', doneWhen: 'a\nb' })).status).toBe(400);
      expect((await w.call('/cards', 'POST', { title: 'x', doneWhen: 'y'.repeat(21) })).status).toBe(400);
      const card = await review(w, { doneWhen: 'it rounds' });
      expect((await gateOf(w, card)).reasons).toEqual([expect.objectContaining({ source: 'checker', code: 'unchecked' })]);
      const bare = await review(w);
      expect((await w.call(`/cards/${bare.id}/check`, 'POST', {})).status).toBe(400);
    } finally { await w.close(); }
  }, 90_000);

  it('adds the checker cost to the card spend (AC-10)', async () => {
    const w = boardWorld();
    try {
      const epic = await w.add('Goal', { kind: 'epic' });
      const card = await review(w, { doneWhen: 'it rounds', parentId: epic.id });
      w.app.services.board.gates.attach({
        build: async () => ({ cardId: card.id, sessionId: 's1', state: 'ready', notice: null, reasons: [], checker: null, builtAt: 'now' }) satisfies DoneGate,
        check: async () => ({ cardId: card.id, sessionId: 's1', state: 'ready', notice: null, reasons: [], checker: { result: 'met', reason: 'ok', costUsd: 0.02 }, builtAt: 'now' }) satisfies DoneGate,
      });
      expect((await w.call(`/cards/${card.id}/check`, 'POST', {})).status).toBe(200);
      const r = (await w.call<EpicResponse>(`/api/projects/${w.projectId}/work/epics/${epic.id}`)).body.rollup;
      expect(r.spend).toMatchObject({ usd: 0.02, unknownRuns: 0 });
    } finally { await w.close(); }
  }, 90_000);
});

describe('only a person completes a card (AC-5)', () => {
  it('calls markDone from the person routes and nowhere in the agile feature', () => {
    const src = (p: string) => fs.readFileSync(path.join(import.meta.dirname, '../../server/src', p), 'utf8');
    const agile = fs.readdirSync(path.join(import.meta.dirname, '../../server/src/features/agile'), { recursive: true }).filter((f) => String(f).endsWith('.ts')).map((f) => src(`features/agile/${f}`)).join('\n');
    expect(agile).not.toMatch(/markDone|\.cards\.|\.move\(|\.settle\(/);
    const boardFiles = fs.readdirSync(path.join(import.meta.dirname, '../../server/src/features/board')).filter((f) => f.endsWith('.ts'));
    const callers = boardFiles.filter((f) => /\.markDone\(/.test(src(`features/board/${f}`)));
    expect(callers.sort()).toEqual(['cards.ts', 'legacy.ts', 'review-routes.ts']);
  });
});
