import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ProjectItem } from '../../contracts/board.ts';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { BoardDb } from '../../server/src/features/board/db.ts';
import { importLegacy } from '../../server/src/features/board/import.ts';
import { BOARD_MIGRATIONS } from '../../server/src/features/board/migrations.ts';
import { ProjectRegistry } from '../../server/src/features/projects/index.ts';
import { Workspaces } from '../../server/src/features/workspace/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { DatabaseProviders, migrate } from '../../server/src/shared/infrastructure/database/index.ts';
import { Store } from '../../server/src/shared/store.ts';
import { boardWorld } from '../support/board.ts';
import { isolatedEnv, makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const item = (id: string, over: Partial<ProjectItem> = {}): ProjectItem => ({ id, text: id, done: false, createdAt: '2026-01-01T00:00:00Z', number: 1, ...over });
const registryAt = (dir: string) => { const store = new Store(dir); return new ProjectRegistry(store, new Workspaces(store), loadConfig({ ACC_DATA_DIR: dir })); };

describe('the migration on real data', () => {
  it('M1: a write during the start-up import waits for it and is refused if the import fails', async () => {
    const providers = new DatabaseProviders(loadConfig(isolatedEnv(tempDir('m1'))));
    try {
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      const db = new BoardDb(providers, async () => { await gate; return new Map([['p1', 'The import did not verify.']]); });
      const early = db.guard('p1');
      release();
      await expect(early).rejects.toMatchObject({ status: 409 });
      await expect(db.guard('p2')).resolves.toBeUndefined();
    } finally { await providers.close(); }
  }, 60_000);

  it('M2: the backup is written aside, verified and renamed; a partial copy is never trusted', () => {
    const dir = tempDir('m2');
    const folder = tempDir('m2-folder');
    fs.writeFileSync(path.join(dir, 'projects.json'), JSON.stringify({ projects: [{ id: 'p1', path: folder, name: 'a', addedAt: 'x', items: [item('i1')] }] }));
    const registry = registryAt(dir);
    registry.backupBeforeBoard();
    const copy = path.join(dir, 'projects.json.pre-board');
    expect(fs.readFileSync(copy)).toEqual(fs.readFileSync(path.join(dir, 'projects.json')));
    expect(fs.existsSync(`${copy}.tmp`)).toBe(false);
    fs.writeFileSync(copy, '{ "projects": [ {"id"');
    expect(() => registry.backupBeforeBoard()).toThrow();
  });

  it('M2: a backup that fails moves nothing and adopts nothing', async () => {
    const providers = new DatabaseProviders(loadConfig(isolatedEnv(tempDir('m2b'))));
    try {
      const db = await providers.store('structured');
      await migrate(db, 'board', BOARD_MIGRATIONS);
      const adopted: string[] = [];
      const refused = await importLegacy(db, { projects: () => [{ id: 'p1', items: [item('i1')], itemCounter: undefined, adopted: false }], backup: () => { throw new Error('disk full'); }, adopt: (id) => { adopted.push(id); } }, loadConfig(isolatedEnv(tempDir('x'))), PERSONAL_SCOPE, () => {});
      expect([...refused.keys()]).toEqual(['p1']);
      expect(adopted).toEqual([]);
      expect(await db.query('SELECT 1 FROM board_card')).toEqual([]);
    } finally { await providers.close(); }
  }, 60_000);

  it('M4: a store recovered empty after the file was stripped is refused, not imported as zero', async () => {
    const data = tempDir('m4');
    const folder = tempDir('m4-folder');
    fs.writeFileSync(path.join(data, 'projects.json'), JSON.stringify({ projects: [{ id: 'p1', path: folder, name: 'a', addedAt: 'x', items: [], itemCounter: 9, boardAdopted: true }] }));
    const app = makeApp({}, undefined, data);
    try {
      await app.services.board.db.open();
      const list = await app.json<{ notice?: string }>('/api/projects/p1/board/cards');
      expect(list.body.notice).toMatch(/recovered empty.*pre-board/);
      expect((await app.json('/api/projects/p1/board/cards', { method: 'POST', body: { title: 'x' } })).status).toBe(409);
      expect(await (await app.services.databases.store('structured')).query("SELECT 1 FROM board_counter WHERE project_id = 'p1'")).toEqual([]);
    } finally { await app.services.databases.close(); }
  }, 60_000);

  it('L4: items the registry could not parse refuse that project instead of stripping them', async () => {
    const data = tempDir('l4');
    const folder = tempDir('l4-folder');
    const file = path.join(data, 'projects.json');
    fs.writeFileSync(file, JSON.stringify({ projects: [{ id: 'p1', path: folder, name: 'a', addedAt: 'x', items: [{ id: 'ok', text: 't', done: false, createdAt: 'x' }, { text: 'no id' }] }] }));
    const app = makeApp({}, undefined, data);
    try {
      await app.services.board.db.open();
      expect(await app.services.board.db.isRefused('p1')).toBe(true);
      expect((await app.json('/api/projects/p1/board/cards', { method: 'POST', body: { title: 'x' } })).status).toBe(409);
      expect(await (await app.services.databases.store('structured')).query('SELECT 1 FROM board_card')).toEqual([]);
    } finally { await app.services.databases.close(); }
  }, 60_000);

  it('L2: a session linked to two items is reported, and every link is counted', async () => {
    const providers = new DatabaseProviders(loadConfig(isolatedEnv(tempDir('l2'))));
    try {
      const db = await providers.store('structured');
      await migrate(db, 'board', BOARD_MIGRATIONS);
      const cfg = loadConfig(isolatedEnv(tempDir('x')));
      const run = (items: ProjectItem[]) => importLegacy(db, { projects: () => [{ id: 'p1', items, itemCounter: undefined, adopted: false }], backup: () => {}, adopt: () => {}, expected: () => items.length }, cfg, PERSONAL_SCOPE, () => {});
      const bad = await run([item('a', { sessionIds: ['s1'] }), item('b', { number: 2, sessionIds: ['s1'] })]);
      expect(bad.get('p1')).toMatch(/more than one item/);
      expect(await db.query('SELECT 1 FROM board_run')).toEqual([]);
      expect((await run([item('a', { sessionIds: ['s1', 's2'] })])).size).toBe(0);
      expect(await db.query('SELECT 1 FROM board_run')).toHaveLength(2);
    } finally { await providers.close(); }
  }, 60_000);
});

describe('the card store under pressure', () => {
  it('M3: two edits at one version let one win and answer 409 to the other', async () => {
    const w = boardWorld();
    try {
      const a = await w.add('Race');
      const [x, y] = await Promise.all([w.call(`/cards/${a.id}`, 'PATCH', { version: 1, title: 'X' }), w.call(`/cards/${a.id}`, 'PATCH', { version: 1, title: 'Y' })]);
      expect([x.status, y.status].sort()).toEqual([200, 409]);
    } finally { await w.close(); }
  }, 60_000);

  it('L3: a system move never overwrites a done made meanwhile', async () => {
    const w = boardWorld();
    try {
      const { board } = w.app.services;
      const a = await w.add('Finished first');
      await board.attach(w.projectId, a.id, 's1', null);
      await w.call(`/cards/${a.id}/done`, 'POST', {});
      await board.cards.settle(PERSONAL_SCOPE, w.projectId, a.id, 'in_review', null, 'in_progress');
      expect((await board.cards.get(PERSONAL_SCOPE, w.projectId, a.id))!.status).toBe('done');
    } finally { await w.close(); }
  }, 60_000);

  it('L5: attaching to a card that is not there links nothing', async () => {
    const w = boardWorld();
    try {
      await expect(w.app.services.board.attach(w.projectId, 'ghost', 's-ghost', null)).rejects.toMatchObject({ status: 404 });
      expect(await (await w.app.services.databases.store('structured')).query('SELECT 1 FROM board_run')).toEqual([]);
    } finally { await w.close(); }
  }, 60_000);

  it('L1: link paths with backslashes, drives or climbing are refused', async () => {
    const w = boardWorld();
    try {
      for (const p of ['..\\..\\x', '\\\\host\\share\\f', 'C:\\x', 'C:x', '/etc/passwd', 'a/../../b', 'a\\b']) {
        expect((await w.call('/cards', 'POST', { title: 'x', links: { files: [p], branch: null } })).status, p).toBe(400);
      }
      expect((await w.call('/cards', 'POST', { title: 'x', links: { files: ['src/a.ts'], branch: null } })).status).toBe(201);
    } finally { await w.close(); }
  }, 60_000);

  it('L6: comments are capped per card, audited without text, and announced', async () => {
    const w = boardWorld({ ACC_BOARD_COMMENTS_MAX: '2' });
    try {
      const a = await w.add('Chatty');
      const events: string[] = [];
      w.app.services.events.on((e) => { if (e.name === 'board-card-changed') events.push(e.cardId); });
      expect((await w.call(`/cards/${a.id}/comments`, 'POST', { text: 'SECRET-ONE' })).status).toBe(201);
      expect((await w.call(`/cards/${a.id}/comments`, 'POST', { text: 'two' })).status).toBe(201);
      expect((await w.call(`/cards/${a.id}/comments`, 'POST', { text: 'three' })).status).toBe(409);
      expect(events).toContain(a.id);
      const rows = w.app.services.audit.snapshot({ area: 'board' }).rows.filter((r) => r.action === 'card commented');
      expect(rows).toHaveLength(2);
      expect(JSON.stringify(rows)).not.toContain('SECRET');
    } finally { await w.close(); }
  }, 60_000);
});
