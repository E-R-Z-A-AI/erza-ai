import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BoardCard, BoardCardDetail, KitSuggestions } from '../../contracts/board.ts';
import { migrate, openPglite } from '../../server/src/shared/infrastructure/database/index.ts';
import { BOARD_MIGRATIONS } from '../../server/src/features/board/migrations.ts';
import { boardWorld } from '../support/board.ts';
import { tempDir } from '../support/fixture.ts';
import { writeKitTask } from '../support/kit-tasks.ts';

const kitWorld = (env: Record<string, string> = {}) => {
  const folder = tempDir('board-kit-project');
  return { folder, w: boardWorld({ ACC_BOARD_KIT_AUTO: '0', ...env }, undefined, folder) };
};

describe('kit tasks that reach the board on their own', () => {
  const auto = () => kitWorld({ ACC_BOARD_KIT_AUTO: '1', ACC_BOARD_KIT_AUTO_MS: '1' });
  const titles = async (w: ReturnType<typeof kitWorld>['w']) => (await w.call<{ cards: BoardCard[] }>('/cards')).body.cards.map((c) => c.title).sort();

  it('adds new tasks under their scope on a board read, once, and picks up later ones', async () => {
    const { folder, w } = auto();
    try {
      writeKitTask(folder, { id: 'T-001', state: 'ready', title: 'First', needs: ['T-002'] });
      writeKitTask(folder, { id: 'T-002', state: 'ready', title: 'Second' });
      const first = (await w.call<{ cards: BoardCard[] }>('/cards')).body.cards;
      expect(first.map((c) => c.title).sort()).toEqual(['First', 'S-001: Demo', 'Second']);
      const epic = first.find((c) => c.kind === 'epic')!;
      expect(first.filter((c) => c.kind !== 'epic').every((c) => c.parentId === epic.id && c.status === 'todo')).toBe(true);
      expect(first.find((c) => c.title === 'First')!.blockedBy).toHaveLength(1);
      expect(await titles(w)).toHaveLength(3);
      writeKitTask(folder, { id: 'T-003', state: 'ready', title: 'Third' });
      const later = (await w.call<{ cards: BoardCard[] }>('/cards')).body.cards;
      expect(later).toHaveLength(4);
      expect(later.filter((c) => c.kind === 'epic')).toHaveLength(1);
      expect((await w.call<KitSuggestions>('/kit/suggestions')).body.tasks).toEqual([]);
    } finally { await w.close(); }
  }, 90_000);

  it('never adds a task again after its card was removed, until the person adds it by hand', async () => {
    const { folder, w } = auto();
    try {
      writeKitTask(folder, { id: 'T-001', state: 'ready', title: 'First' });
      const card = (await w.call<{ cards: BoardCard[] }>('/cards')).body.cards.find((c) => c.title === 'First')!;
      expect((await w.call(`/cards/${card.id}`, 'DELETE')).status).toBeLessThan(300);
      expect(await titles(w)).toEqual(['S-001: Demo']);
      expect((await w.call<KitSuggestions>('/kit/suggestions')).body.tasks.map((t) => t.ref)).toEqual(['S-001/T-001']);
      expect((await w.call('/kit/cards', 'POST', { ref: 'S-001/T-001' })).status).toBe(201);
      expect(await titles(w)).toEqual(['First', 'S-001: Demo']);
    } finally { await w.close(); }
  }, 90_000);

  it('leaves everything to the panel when the setting is off', async () => {
    const { folder, w } = kitWorld({ ACC_BOARD_KIT_AUTO: '0' });
    try {
      writeKitTask(folder, { id: 'T-001', state: 'ready' });
      expect(await titles(w)).toEqual([]);
      expect((await w.call<KitSuggestions>('/kit/suggestions')).body.tasks).toHaveLength(1);
    } finally { await w.close(); }
  }, 90_000);

  it('lists specs that no task reads', async () => {
    const { folder, w } = kitWorld();
    try {
      fs.mkdirSync(path.join(folder, '.agents', 'specs'), { recursive: true });
      fs.writeFileSync(path.join(folder, '.agents', 'specs', '39-rounding.md'), '# 39 - Rounding\n\nRound to cents.\n');
      fs.writeFileSync(path.join(folder, '.agents', 'specs', '40-tax.md'), '# 40 - Tax\n\nBody.\n');
      writeKitTask(folder, { id: 'T-001', state: 'ready' });
      const task = path.join(folder, '.agents', 'tasks', 'S-001-demo', 'T-001-job', 'CONTRACT.md');
      fs.appendFileSync(task, '\nReads .agents/specs/40-tax.md first.\n');
      const { specs } = (await w.call<KitSuggestions>('/kit/suggestions')).body;
      expect(specs).toEqual([{ file: '.agents/specs/39-rounding.md', number: '39', title: 'Rounding' }]);
    } finally { await w.close(); }
  }, 90_000);
});

describe('a card linked to a kit task', () => {
  it('offers unlinked open tasks, creates a linked card with the acceptance bullets, and never offers done/ or linked ones', async () => {
    const { folder, w } = kitWorld();
    try {
      writeKitTask(folder, { id: 'T-001', state: 'ready', title: 'Round prices', accept: ['Rounds to cents', 'Keeps sign'] });
      writeKitTask(folder, { id: 'T-002', state: 'active', title: 'Second' });
      writeKitTask(folder, { scope: 'S-009', id: 'T-001', state: 'done', done: true, title: 'Old' });
      const first = (await w.call<KitSuggestions>('/kit/suggestions')).body.tasks;
      expect(first.map((t) => t.ref)).toEqual(['S-001/T-001', 'S-001/T-002']);
      const made = await w.call<{ card: BoardCard }>('/kit/cards', 'POST', { ref: 'S-001/T-001' });
      expect(made.status).toBe(201);
      expect(made.body.card).toMatchObject({ title: 'Round prices', links: { files: [], branch: null, task: 'S-001/T-001' } });
      expect(made.body.card.criteria.map((c) => c.text)).toEqual(['Rounds to cents', 'Keeps sign']);
      expect((await w.call<KitSuggestions>('/kit/suggestions')).body.tasks.map((t) => t.ref)).toEqual(['S-001/T-002']);
      expect((await w.call('/kit/cards', 'POST', { ref: 'S-001/T-001' })).status).toBe(409);
      expect((await w.call('/kit/cards', 'POST', { ref: 'S-004/T-004' })).status).toBe(404);
    } finally { await w.close(); }
  }, 90_000);

  it('refuses a malformed ref everywhere it is accepted', async () => {
    const { folder, w } = kitWorld({ ACC_BOARD_LINK_CHARS: '30' });
    try {
      writeKitTask(folder, { id: 'T-001', state: 'ready' });
      const card = await w.add('Plain');
      const bad = ['../S-001/T-001', 'S-001/../T-001', '/etc/passwd', String.raw`C:\x`, String.raw`S-001\T-001`, 'S-001/T-001/x', `S-001/T-${'1'.repeat(40)}`, 'S-001/T-001\0', '', 7];
      for (const ref of bad) {
        expect((await w.call('/kit/cards', 'POST', { ref })).status, String(ref)).toBe(400);
        expect((await w.call(`/cards/${card.id}`, 'PATCH', { version: 1, links: { files: [], branch: null, task: ref } })).status, String(ref)).toBe(400);
      }
      expect((await w.call<BoardCardDetail>(`/cards/${card.id}`)).body.kit).toBeNull();
    } finally { await w.close(); }
  }, 90_000);

  it('shows the task in the detail, keeps the link through a files edit, and proposes without ever moving the card', async () => {
    const { folder, w } = kitWorld();
    try {
      writeKitTask(folder, { id: 'T-001', state: 'active', report: '## Progress\nx\n' });
      const card = (await w.call<{ card: BoardCard }>('/kit/cards', 'POST', { ref: 'S-001/T-001' })).body.card;
      const open = async () => (await w.call<BoardCardDetail>(`/cards/${card.id}`)).body;
      expect((await open()).kit).toMatchObject({ ref: 'S-001/T-001', proposal: null, task: { state: 'active', owner: 'dana', report: '.agents/tasks/S-001-demo/T-001-job/REPORT.md' } });

      const kept = await w.call<{ card: BoardCard }>(`/cards/${card.id}`, 'PATCH', { version: 1, links: { files: ['a.ts'], branch: 'b' } });
      expect(kept.body.card.links).toEqual({ files: ['a.ts'], branch: 'b', task: 'S-001/T-001', spec: null });

      writeKitTask(folder, { id: 'T-001', state: 'review' });
      expect((await open()).kit?.proposal).toBe('review');
      writeKitTask(folder, { id: 'T-001', state: 'blocked', report: '## Scope request\nNeeds the db folder.\n' });
      expect((await open()).kit).toMatchObject({ proposal: 'blocked', task: { reason: 'Needs the db folder.' } });
      writeKitTask(folder, { id: 'T-001', state: 'done' });
      const done = await open();
      expect(done.kit?.proposal).toBe('done');
      expect(done.card.status).toBe('todo');

      const marked = await w.call<{ card: BoardCard }>(`/cards/${card.id}/done`, 'POST', {});
      expect(marked.body.card.status).toBe('done');
      expect((await open()).kit?.proposal).toBeNull();
    } finally { await w.close(); }
  }, 90_000);

  it('shows a moved scope as done and a missing task as missing, never an error', async () => {
    const { folder, w } = kitWorld();
    try {
      writeKitTask(folder, { id: 'T-001', state: 'review' });
      const card = (await w.call<{ card: BoardCard }>('/kit/cards', 'POST', { ref: 'S-001/T-001' })).body.card;
      fs.rmSync(path.join(folder, '.agents', 'tasks', 'S-001-demo'), { recursive: true });
      writeKitTask(folder, { id: 'T-001', state: 'done', done: true });
      expect((await w.call<BoardCardDetail>(`/cards/${card.id}`)).body.kit).toMatchObject({ proposal: 'done', task: { state: 'done' } });
      fs.rmSync(path.join(folder, '.agents'), { recursive: true });
      const gone = await w.call<BoardCardDetail>(`/cards/${card.id}`);
      expect(gone.status).toBe(200);
      expect(gone.body.kit).toEqual({ ref: 'S-001/T-001', task: null, proposal: null });
    } finally { await w.close(); }
  }, 90_000);

  it('reads no more than the settings allow', async () => {
    const { folder, w } = kitWorld({ ACC_BOARD_KIT_TASKS_MAX: '1', ACC_BOARD_CRITERIA_MAX: '1', ACC_BOARD_CRITERION_CHARS: '5' });
    try {
      writeKitTask(folder, { id: 'T-001', state: 'ready', accept: ['abcdefghij', 'two'] });
      writeKitTask(folder, { id: 'T-002', state: 'ready' });
      const tasks = (await w.call<KitSuggestions>('/kit/suggestions')).body.tasks;
      expect(tasks).toHaveLength(1);
      expect(tasks[0].accept).toEqual(['abcde']);
    } finally { await w.close(); }
  }, 90_000);
});

describe('the kit-task migration', () => {
  it('gives a card saved before it a null task and a new card the same shape', async () => {
    const db = await openPglite(path.join(tempDir('board-kit-db'), 'db'));
    try {
      await migrate(db, 'board', BOARD_MIGRATIONS.slice(0, 1));
      await db.run(`INSERT INTO board_card (id, project_id, number, title, status, position, created_at, updated_at, scope_kind, scope_id) VALUES ('a', 'p', 1, 'Old', 'todo', 1, 'x', 'x', 'k', 'i')`);
      expect((await migrate(db, 'board', BOARD_MIGRATIONS)).applied).toEqual(['002-board-kit-task', '003-board-waiting-stays-todo', '004-board-epic', '005-board-gate', '006-board-kit-removed', '007-board-proposals', '008-board-kit-task-unique']);
      await db.run(`INSERT INTO board_card (id, project_id, number, title, status, position, created_at, updated_at, scope_kind, scope_id) VALUES ('b', 'p', 2, 'New', 'todo', 2, 'x', 'x', 'k', 'i')`);
      const rows = await db.query<{ id: string; links: unknown }>('SELECT id, links FROM board_card ORDER BY id');
      expect(rows.map((r) => r.links)).toEqual([{ files: [], branch: null, task: null }, { files: [], branch: null, task: null }]);
      expect((await migrate(db, 'board', BOARD_MIGRATIONS)).applied).toEqual([]);
    } finally { await db.close(); }
  }, 60_000);
});

describe('the waiting migration', () => {
  it('puts a card blocked only because it waited back to to do and leaves one blocked by a failure alone', async () => {
    const db = await openPglite(path.join(tempDir('board-wait-db'), 'db'));
    try {
      await migrate(db, 'board', BOARD_MIGRATIONS.slice(0, 2));
      const row = (id: string, n: number, reason: string) => db.run(`INSERT INTO board_card (id, project_id, number, title, status, blocked_reason, position, created_at, updated_at, scope_kind, scope_id) VALUES ('${id}', 'p', ${n}, 'T', 'blocked', '${reason}', ${n}, 'x', 'x', 'k', 'i')`);
      await row('w', 1, 'Waiting for ORDE-5');
      await row('f', 2, 'The session failed');
      await migrate(db, 'board', BOARD_MIGRATIONS);
      expect(await db.query('SELECT id, status, blocked_reason AS reason FROM board_card ORDER BY id')).toEqual([{ id: 'f', status: 'blocked', reason: 'The session failed' }, { id: 'w', status: 'todo', reason: null }]);
    } finally { await db.close(); }
  }, 60_000);

  it('keeps the oldest card on a task two cards already shared and makes the link unique', async () => {
    const db = await openPglite(path.join(tempDir('board-dup-db'), 'db'));
    try {
      await migrate(db, 'board', BOARD_MIGRATIONS.slice(0, 7));
      const row = (id: string, n: number) => db.run(`INSERT INTO board_card (id, project_id, number, title, status, links, position, created_at, updated_at, scope_kind, scope_id) VALUES ('${id}', 'p', ${n}, 'T', 'todo', '{"files":[],"branch":null,"task":"S-001/T-001"}'::jsonb, ${n}, 'x', 'x', 'k', 'i')`);
      await row('a', 1);
      await row('b', 2);
      await migrate(db, 'board', BOARD_MIGRATIONS);
      expect(await db.query("SELECT id, links->>'task' AS task FROM board_card ORDER BY id")).toEqual([{ id: 'a', task: 'S-001/T-001' }, { id: 'b', task: null }]);
      await expect(row('c', 3)).rejects.toThrow();
    } finally { await db.close(); }
  }, 60_000);
});
