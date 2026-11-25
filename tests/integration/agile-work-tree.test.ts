import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { EpicProposal, EpicResponse, EpicsResponse } from '../../contracts/agile.ts';
import type { BoardCard, BoardCardDetail, KitScopeResponse } from '../../contracts/board.ts';
import { boardWorld } from '../support/board.ts';
import { tempDir } from '../support/fixture.ts';
import { writeKitTask } from '../support/kit-tasks.ts';

type World = ReturnType<typeof boardWorld>;
const epicOf = (w: World, title = 'Goal') => w.add(title, { kind: 'epic' });
const work = (w: World, p: string, method = 'GET', body?: unknown) => w.call(`/api/projects/${w.projectId}/work${p}`, method, body);

describe('the work tree: epic, card, sub-task', () => {
  it('accepts a card under an epic and refuses an epic under any card (AC-1)', async () => {
    const w = boardWorld();
    try {
      const epic = await epicOf(w);
      const card = await w.add('Card', { parentId: epic.id });
      expect(card.parentId).toBe(epic.id);
      const other = await epicOf(w, 'Other');
      expect((await w.call('/cards', 'POST', { title: 'Nested', kind: 'epic', parentId: epic.id })).status).toBe(400);
      expect((await w.call('/cards', 'POST', { title: 'Nested', kind: 'epic', parentId: card.id })).status).toBe(400);
      expect((await w.call(`/cards/${other.id}`, 'PATCH', { version: other.version, parentId: epic.id })).status).toBe(400);
    } finally { await w.close(); }
  }, 90_000);

  it('allows epic, card, sub-task and refuses a sub-task with a child (AC-2)', async () => {
    const w = boardWorld();
    try {
      const epic = await epicOf(w);
      const card = await w.add('Card', { parentId: epic.id });
      const sub = await w.add('Sub', { parentId: card.id });
      expect(sub.parentId).toBe(card.id);
      expect((await w.call('/cards', 'POST', { title: 'Too deep', parentId: sub.id })).status).toBe(400);
    } finally { await w.close(); }
  }, 90_000);

  it('rolls up on read with no write to the epic, and never completes it (AC-3, AC-4)', async () => {
    const w = boardWorld();
    try {
      const epic = await epicOf(w);
      const kids = [] as BoardCard[];
      for (const t of ['a', 'b', 'c', 'd']) kids.push(await w.add(t, { parentId: epic.id, criteria: [{ text: `${t} works`, state: 'met' }] }));
      await w.call(`/cards/${kids[0].id}/done`, 'POST', {});
      await w.call(`/cards/${kids[1].id}/done`, 'POST', {});
      await w.call(`/cards/${kids[2].id}/move`, 'POST', { status: 'in_review' });
      const first = (await work(w, `/epics/${epic.id}`)).body as unknown as EpicResponse;
      expect(first.rollup.cards.byStatus).toMatchObject({ done: 2, in_review: 1, todo: 1 });
      expect(first.rollup.criteria).toEqual({ met: 4, total: 4 });
      expect(first.rollup.state).toBe('open');
      const before = (await w.call<BoardCardDetail>(`/cards/${epic.id}`)).body.card;

      await w.call(`/cards/${kids[2].id}/done`, 'POST', {});
      await w.call(`/cards/${kids[3].id}/done`, 'POST', {});
      const after = (await work(w, `/epics/${epic.id}`)).body as unknown as EpicResponse;
      expect(after.rollup.state).toBe('ready-to-close');
      expect(after.epic.status).toBe('todo');
      expect(after.epic.version).toBe(before.version);
      expect((await w.call(`/cards/${epic.id}`, 'PATCH', { version: before.version, status: 'done' })).status).toBe(400);
      expect((await w.call(`/cards/${epic.id}/move`, 'POST', { status: 'done' })).status).toBe(400);
      expect(((await work(w, '/epics')).body as unknown as EpicsResponse).epics.map((e) => e.state)).toEqual(['ready-to-close']);
      expect((await w.call(`/cards/${epic.id}/done`, 'POST', {})).status).toBe(200);
    } finally { await w.close(); }
  }, 90_000);

  it('counts a run with no cost as unknown and leaves it out of the dollars (AC-5)', async () => {
    const w = boardWorld();
    try {
      const epic = await epicOf(w);
      const card = await w.add('Run', { parentId: epic.id });
      const db = await w.app.services.board.db.open();
      await db.run("INSERT INTO board_run (session_id, card_id, started_at, seq, cost_usd) VALUES ('s1', $1, 'x', 1, NULL), ('s2', $1, 'x', 2, 0.4)", [card.id]);
      const r = ((await work(w, `/epics/${epic.id}`)).body as unknown as EpicResponse).rollup;
      expect(r.spend).toMatchObject({ usd: 0.4, unknownRuns: 1 });
    } finally { await w.close(); }
  }, 90_000);

  it('turns an imported kit scope into an epic with linked cards and needs as blockers (AC-6)', async () => {
    const folder = tempDir('agile-kit');
    const w = boardWorld({}, undefined, folder);
    try {
      writeKitTask(folder, { id: 'T-001', state: 'ready', title: 'First' });
      writeKitTask(folder, { id: 'T-002', state: 'ready', title: 'Second', needs: ['S-001/T-001'] });
      const made = (await w.call<KitScopeResponse>('/kit/scopes', 'POST', { scope: 'S-001' })).body;
      expect(made.parent.kind).toBe('epic');
      expect(made.cards.map((c) => c.links.task).sort()).toEqual(['S-001/T-001', 'S-001/T-002']);
      expect(made.cards.every((c) => c.parentId === made.parent.id)).toBe(true);
      expect(made.cards.find((c) => c.links.task === 'S-001/T-002')!.blockedBy).toHaveLength(1);
    } finally { await w.close(); }
  }, 90_000);

  it('keeps a card whose kit task is gone and shows the link without a task (AC-7)', async () => {
    const w = boardWorld();
    try {
      const card = await w.add('Orphan', { links: { files: [], branch: null, task: 'S-009/T-009' } });
      const d = (await w.call<BoardCardDetail>(`/cards/${card.id}`)).body;
      expect(d.card.links.task).toBe('S-009/T-009');
      expect(d.kit).toMatchObject({ ref: 'S-009/T-009', task: null });
    } finally { await w.close(); }
  }, 90_000);

  it('proposes cards from a spec and creates nothing until applied (AC-8)', async () => {
    const folder = tempDir('agile-spec');
    fs.mkdirSync(path.join(folder, 'specs'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'specs/one.md'), '# Round prices\n\n## Acceptance criteria\n- AC-1: rounds to cents\n- AC-2: keeps the sign\n\n## Other\n- not a criterion\n');
    const w = boardWorld({}, undefined, folder);
    try {
      const r = await work(w, '/epics/from-spec', 'POST', { path: 'specs/one.md' });
      expect(r.status).toBe(200);
      const p = r.body as unknown as EpicProposal;
      expect(p.epic).toMatchObject({ title: 'Round prices', kind: 'epic', links: { spec: 'specs/one.md' } });
      expect(p.cards.map((c) => c.title)).toEqual(['AC-1: rounds to cents', 'AC-2: keeps the sign']);
      expect((await w.call<{ cards: unknown[] }>('/cards')).body.cards).toHaveLength(0);
    } finally { await w.close(); }
  }, 90_000);

  it('refuses a spec link outside the project or into a protected path (AC-9)', async () => {
    const folder = tempDir('agile-spec-bad');
    const w = boardWorld({}, undefined, folder);
    try {
      for (const spec of ['../outside.md', '/etc/passwd.md', '.env.md', '.git/hooks/note.md', 'notes.txt']) {
        const body = { title: 'x', kind: 'epic', links: { files: [], branch: null, spec } };
        expect((await w.call('/cards', 'POST', body)).status, spec).toBe(400);
      }
      expect((await work(w, '/epics/from-spec', 'POST', { path: '../x.md' })).status).toBe(400);
    } finally { await w.close(); }
  }, 90_000);

  it('cannot start an epic, and an epic with cards cannot be deleted (AC-10)', async () => {
    const w = boardWorld();
    try {
      const epic = await epicOf(w);
      await w.add('Child', { parentId: epic.id });
      expect((await w.call(`/cards/${epic.id}/start-plan`, 'POST', {})).status).toBe(400);
      expect((await w.call(`/cards/${epic.id}`, 'DELETE')).status).toBe(409);
      expect((await w.call('/cards', 'POST', { title: 'Epic with budget', kind: 'epic', budgetUsd: 3 })).status).toBe(400);
    } finally { await w.close(); }
  }, 90_000);
});
