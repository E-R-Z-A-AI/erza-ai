import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ProjectItem } from '../../contracts/board.ts';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { BoardDb } from '../../server/src/features/board/db.ts';
import { importLegacy } from '../../server/src/features/board/import.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { DatabaseProviders, migrate } from '../../server/src/shared/infrastructure/database/index.ts';
import { BOARD_MIGRATIONS } from '../../server/src/features/board/migrations.ts';
import { isolatedEnv, makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const items: ProjectItem[] = [
  { id: 'i-backlog', text: 'Backlog thing', done: false, createdAt: '2026-01-01T00:00:00Z', status: 'backlog', number: 1 },
  { id: 'i-todo', text: 'Plain todo', done: false, createdAt: '2026-01-02T00:00:00Z', number: 3 },
  { id: 'i-doing', text: 'Doing', done: false, createdAt: '2026-01-03T00:00:00Z', status: 'in_progress', number: 4, sessionIds: ['s1', 's2'] },
  { id: 'i-review', text: 'Review', done: false, createdAt: '2026-01-04T00:00:00Z', status: 'in_review', number: 5, sessionIds: ['s3'] },
  { id: 'i-blocked', text: 'Blocked', done: false, createdAt: '2026-01-05T00:00:00Z', status: 'blocked', number: 6 },
  { id: 'i-done', text: 'Finished', done: true, createdAt: '2026-01-06T00:00:00Z', status: 'done', number: 7 },
  { id: 'i-old-done', text: 'From before statuses', done: true, createdAt: '2026-01-07T00:00:00Z' },
  { id: 'i-unnumbered', text: 'x'.repeat(260), done: false, createdAt: '2026-01-08T00:00:00Z' },
];

function seed(data: string, folder: string): string {
  const file = path.join(data, 'projects.json');
  fs.writeFileSync(file, JSON.stringify({ projects: [{ id: 'p1', path: folder, name: 'Shop', addedAt: '2026-01-01T00:00:00Z', items, itemCounter: 20 }] }, null, 2));
  return file;
}

describe('moving the saved items to the board', () => {
  it('keeps ids, statuses, session ids and numbers, takes a counter of max(itemCounter, numbers), and does nothing the second time (AC-1, AC-2)', async () => {
    const data = tempDir('import-data');
    const file = seed(data, tempDir('import-folder'));
    const first = makeApp({}, undefined, data);
    try {
      const board = first.services.board;
      const got = await board.cards.byProject(PERSONAL_SCOPE, 'p1');
      expect(got.map((c) => [c.id, c.status, c.number, c.sessionIds])).toEqual(expect.arrayContaining([
        ['i-backlog', 'backlog', 1, []], ['i-todo', 'todo', 3, []], ['i-doing', 'in_progress', 4, ['s1', 's2']], ['i-review', 'in_review', 5, ['s3']],
        ['i-blocked', 'blocked', 6, []], ['i-done', 'done', 7, []], ['i-old-done', 'done', 21, []],
      ]));
      const long = got.find((c) => c.id === 'i-unnumbered')!;
      expect(long.number).toBe(22);
      expect(long.title).toHaveLength(first.config.boardTitleChars);
      expect((await board.cards.get(PERSONAL_SCOPE, 'p1', 'i-unnumbered'))!.description).toBe('x'.repeat(60));
      expect((await board.cards.create(PERSONAL_SCOPE, 'p1', { title: 'next' }, { kind: 'person' })).number).toBe(23);
      expect(JSON.parse(fs.readFileSync(`${file}.pre-board`, 'utf8')).projects[0]).toMatchObject({ items, itemCounter: 20 });
      expect(JSON.parse(fs.readFileSync(file, 'utf8')).projects[0].items).toEqual([]);
      expect(first.registry.get('p1')!.items).toHaveLength(9);
    } finally { await first.services.databases.close(); }

    const second = makeApp({}, undefined, data);
    try {
      const db = await second.services.databases.store('structured');
      await second.services.board.db.open();
      expect(Number((await db.query<{ n: number }>('SELECT count(*)::int AS n FROM board_card WHERE project_id = $1', ['p1']))[0].n)).toBe(9);
      expect(await db.query('SELECT * FROM board_import')).toHaveLength(1);
    } finally { await second.services.databases.close(); }
  }, 90_000);

  it('rolls back on a count mismatch, never adopts the project, and blocks its writes (AC-2)', async () => {
    const data = tempDir('import-data');
    const providers = new DatabaseProviders(loadConfig(isolatedEnv(data)));
    const cfg = loadConfig(isolatedEnv(data));
    try {
      const db = await providers.store('structured');
      await migrate(db, 'board', BOARD_MIGRATIONS);
      const adopted: string[] = [];
      let backups = 0;
      const refused = await importLegacy(db, {
        projects: () => [{ id: 'p1', items, itemCounter: 20, adopted: false }, { id: 'p2', items: [items[0]], itemCounter: undefined, adopted: false }],
        backup: () => { backups++; }, adopt: (id) => { adopted.push(id); }, expected: (id) => (id === 'p1' ? items.length + 1 : 1),
      }, cfg, PERSONAL_SCOPE, () => {});
      expect([...refused.keys()]).toEqual(['p1']);
      expect(adopted).toEqual(['p2']);
      expect(backups).toBe(1);
      expect(await db.query("SELECT 1 FROM board_card WHERE project_id = 'p1'")).toEqual([]);
      expect(await db.query("SELECT 1 FROM board_counter WHERE project_id = 'p1'")).toEqual([]);

      const guarded = new BoardDb(providers, async () => refused);
      await guarded.open();
      await expect(guarded.guard('p1')).rejects.toThrow(/read-only/);
      await expect(guarded.guard('p2')).resolves.toBeUndefined();
    } finally { await providers.close(); }
  }, 90_000);
});
