import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { createBackup, restoreBackup } from '../../server/src/features/lifecycle/index.ts';
import { DatabaseProviders, dumpStopped, migrate, openPglite, openPostgres, STRUCTURED_DIR, STRUCTURED_DUMP, type Database, type Migration } from '../../server/src/shared/infrastructure/database/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv, makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const NOTES: Migration[] = [
  { id: '001-notes', up: 'CREATE TABLE notes (id TEXT PRIMARY KEY, scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL, body TEXT NOT NULL);' },
  { id: '002-notes-index', up: 'CREATE INDEX notes_scope ON notes (scope_kind, scope_id);' },
];

// Every repository behaviour is checked on both providers: the server path is never left untested.
const server = process.env.ACC_TEST_POSTGRES_URL;
const created: string[] = [];
async function freshPostgres(): Promise<Database> {
  const name = `erza_test_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const admin = postgres(server!, { max: 1, onnotice: () => {} });
  try { await admin.unsafe(`CREATE DATABASE ${name}`); } finally { await admin.end(); }
  created.push(name);
  const url = new URL(server!); url.pathname = `/${name}`;
  return openPostgres(url.toString(), 2);
}
afterAll(async () => {
  if (!server || !created.length) return;
  const admin = postgres(server, { max: 1, onnotice: () => {} });
  try { for (const name of created) await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`); } finally { await admin.end(); }
});

const providers: { name: string; open: () => Promise<Database>; skip: boolean }[] = [
  { name: 'pglite', open: () => openPglite(path.join(tempDir('pglite'), 'structured')), skip: false },
  { name: 'postgres', open: freshPostgres, skip: !server },
];

for (const p of providers) {
  describe.skipIf(p.skip)(`the structured database on ${p.name}`, () => {
    it('lets concurrent migrations of one feature run one after the other without a clash', async () => {
      const db = await p.open();
      try {
        const results = await Promise.all(Array.from({ length: 6 }, () => migrate(db, 'notes', NOTES)));
        expect(results.flatMap((r) => r.applied).sort()).toEqual(['001-notes', '002-notes-index']);
      } finally { await db.close(); }
    }, 60_000);

    it('applies each migration once from empty, refuses a changed one, and keeps a failed transaction out', async () => {
      const db = await p.open();
      try {
        expect(await migrate(db, 'notes', NOTES)).toEqual({ applied: ['001-notes', '002-notes-index'] });
        expect(await migrate(db, 'notes', NOTES)).toEqual({ applied: [] });
        await expect(migrate(db, 'notes', [{ ...NOTES[0], up: `${NOTES[0].up} -- edited` }])).rejects.toThrow(/001-notes of notes was changed after it was applied/);

        expect(await db.run('INSERT INTO notes VALUES ($1, $2, $3, $4)', ['n1', 'personal', 'me', 'first'])).toEqual({ changes: 1 });
        await expect(db.transaction(async (tx) => {
          await tx.run('INSERT INTO notes VALUES ($1, $2, $3, $4)', ['n2', 'personal', 'me', 'second']);
          throw new Error('stop');
        })).rejects.toThrow('stop');
        await db.transaction(async (tx) => { await tx.run('UPDATE notes SET body = $1 WHERE id = $2', ['changed', 'n1']); });
        expect(await db.query<{ id: string; body: string }>('SELECT id, body FROM notes WHERE scope_kind = $1 ORDER BY id', ['personal'])).toEqual([{ id: 'n1', body: 'changed' }]);
      } finally { await db.close(); }
    }, 60_000);
  });
}

describe('the embedded database', () => {
  it('lets one process write at a time, takes over a lock left by a dead one, and frees it on close', async () => {
    const dir = path.join(tempDir('pglite-lock'), 'structured');
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    fs.writeFileSync(`${dir}.lock`, '999999');
    const first = await openPglite(dir);
    try {
      expect(fs.readFileSync(`${dir}.lock`, 'utf8')).toBe(String(process.pid));
      fs.writeFileSync(`${dir}.lock`, String(process.ppid));
      await expect(openPglite(dir)).rejects.toThrow(/open in another ERZA process/);
      fs.writeFileSync(`${dir}.lock`, String(process.pid));
    } finally { await first.close(); }
    expect(fs.existsSync(`${dir}.lock`)).toBe(false);
  }, 60_000);

  it('goes into a backup as a dump, never as live files, and comes back on the first open after a restore', async () => {
    const root = tempDir('pglite-backup');
    const config = loadConfig({ ...isolatedEnv(path.join(root, 'data')), ACC_BACKUP_DIR: path.join(root, 'backups') });
    const live = new DatabaseProviders(config);
    expect(await live.dump()).toBeNull();
    const db = await live.store('structured');
    expect(await live.store('structured')).toBe(db);
    await migrate(db, 'notes', NOTES);
    await db.run("INSERT INTO notes SELECT 'n' || g, 'personal', 'me', 'نص ' || g FROM generate_series(1, 500) g");

    const backup = createBackup(config, { structured: await live.dump() });
    expect(fs.existsSync(path.join(backup.dir, STRUCTURED_DUMP))).toBe(true);
    expect(fs.existsSync(path.join(backup.dir, STRUCTURED_DIR))).toBe(false);
    await live.close();

    restoreBackup(config, backup.dir);
    const back = new DatabaseProviders(config);
    try {
      const restored = await back.store('structured');
      expect(await restored.query<{ n: number }>('SELECT count(*)::int AS n FROM notes')).toEqual([{ n: 500 }]);
      expect(await restored.query<{ body: string }>("SELECT body FROM notes WHERE id = 'n7'")).toEqual([{ body: 'نص 7' }]);
      expect(await migrate(restored, 'notes', NOTES)).toEqual({ applied: [] });
      expect(fs.existsSync(path.join(config.dataDir, STRUCTURED_DUMP))).toBe(false);
    } finally { await back.close(); }
    expect(await dumpStopped(config.dataDir)).toBeInstanceOf(Uint8Array);
  }, 180_000);
});

describe('the dump route for a backup made while ERZA runs', () => {
  it('answers nothing before the database exists, then the database itself', async () => {
    const app = makeApp();
    expect((await app.json<{ dump: string | null }>('/api/lifecycle/structured-dump', { method: 'POST' })).body).toEqual({ dump: null });
    const db = await app.services.databases.store('structured');
    try {
      await migrate(db, 'notes', NOTES);
      const { body } = await app.json<{ dump: string | null }>('/api/lifecycle/structured-dump', { method: 'POST' });
      expect(Buffer.from(body.dump!, 'base64').subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]));
    } finally { await app.services.databases.close(); }
  }, 120_000);
});
