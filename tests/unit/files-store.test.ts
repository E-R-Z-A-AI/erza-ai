import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { DiskFileStore, FileRefused, type FileLimits } from '../../server/src/features/files/index.ts';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { tempDir } from '../support/fixture.ts';

const LIMITS: FileLimits = { maxBytes: 4_096, maxTotalBytes: 20_000, maxPerRun: 2, retentionHours: 1, sweepMinutes: 10, types: ['pdf', 'txt', 'md', 'png', 'json', 'docx'] };
const OTHER = { kind: 'client' as const, id: 'acme' };
const PDF = Buffer.from('%PDF-1.7\n% fake pdf body\n');

const dbs: DatabaseProviders[] = [];
afterEach(async () => { await Promise.all(dbs.splice(0).map((d) => d.close())); });

function world(limits: Partial<FileLimits> = {}) {
  const dir = tempDir('files');
  const databases = new DatabaseProviders({ dataDir: tempDir('files-db'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
  dbs.push(databases);
  let now = new Date('2026-11-21T10:00:00Z');
  const audit: AuditNote[] = [];
  const store = new DiskFileStore({ databases, dir, limits: { ...LIMITS, ...limits }, audit: (n) => audit.push(n), now: () => now });
  return { store, dir, audit, at: (iso: string) => { now = new Date(iso); } };
}

const stream = (data: Buffer | string, chunk = 1_000) => {
  const bytes = Buffer.from(data);
  let at = 0;
  return new ReadableStream<Uint8Array>({ pull(c) { if (at >= bytes.length) { c.close(); return; } c.enqueue(new Uint8Array(bytes.subarray(at, at += chunk))); } });
};
const read = async (s: ReadableStream<Uint8Array>) => Buffer.from(await new Response(s).arrayBuffer());
const filesUnder = (dir: string): string[] => fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)) : [];
const refused = async (work: Promise<unknown>, code: FileRefused['code']) => { await expect(work).rejects.toBeInstanceOf(FileRefused); await work.catch((e: FileRefused) => expect(e.code).toBe(code)); };

describe('the file store', () => {
  it('stores a stream with the sniffed type and gives back the same bytes (AC-1)', async () => {
    const { store, audit } = world();
    const ref = await store.put(PERSONAL_SCOPE, 'report.pdf', 'application/pdf', stream(PDF, 7), { source: 'step', runId: 'r1', nodeId: 'n1' });
    expect(ref).toMatchObject({ name: 'report.pdf', mime: 'application/pdf', size: PDF.length });
    expect(await read(await store.open(PERSONAL_SCOPE, ref.fileId))).toEqual(PDF);
    expect(await store.stat(PERSONAL_SCOPE, ref.fileId)).toMatchObject({ declaredMime: 'application/pdf', origin: { source: 'step', runId: 'r1', nodeId: 'n1' }, expiresAt: '2026-11-21T11:00:00.000Z' });
    const tmp = await store.tempPath(PERSONAL_SCOPE, ref.fileId);
    expect(fs.readFileSync(tmp.path)).toEqual(PDF);
    await tmp.release();
    expect(fs.existsSync(tmp.path)).toBe(false);
    expect(audit.map((a) => a.action)).toContain('file stored');
    expect(JSON.stringify(audit)).not.toContain('report.pdf');
  });

  it('refuses a stream over the cap and leaves no file; quota and the per-run limit hold (AC-2)', async () => {
    const { store, dir } = world();
    await refused(store.put(PERSONAL_SCOPE, 'big.txt', 'text/plain', stream('x'.repeat(LIMITS.maxBytes + 1))), 'too-large');
    expect(filesUnder(dir)).toEqual([]);
    for (let i = 0; i < 2; i++) await store.put(PERSONAL_SCOPE, `a${i}.txt`, 'text/plain', stream('hi'), { source: 'step', runId: 'run-a' });
    await refused(store.put(PERSONAL_SCOPE, 'a3.txt', 'text/plain', stream('hi'), { source: 'step', runId: 'run-a' }), 'run-limit');
    const small = world({ maxTotalBytes: 10 });
    await small.store.put(PERSONAL_SCOPE, 'a.txt', 'text/plain', stream('12345678'));
    await refused(small.store.put(PERSONAL_SCOPE, 'b.txt', 'text/plain', stream('12345')), 'quota');
    expect(filesUnder(small.dir)).toHaveLength(1);
  });

  it('cleans hostile names, which never reach the path (AC-2)', async () => {
    const { store, dir } = world();
    for (const [raw, clean] of [['../../x', '.._.._x'], ['a\u0000b.pdf', 'ab.pdf'], ['evil‮txt.exe', 'eviltxt.exe'], ['trail. . ', 'trail'], ['', 'file']]) {
      expect((await store.put(PERSONAL_SCOPE, raw, '', stream('hello'))).name).toBe(clean);
    }
    const long = await store.put(PERSONAL_SCOPE, `${'n'.repeat(400)}.txt`, '', stream('hello'));
    expect(long.name).toHaveLength(255);
    for (const f of filesUnder(dir)) { expect(path.basename(f)).toMatch(/^[0-9a-f-]{36}$/); expect(path.resolve(f).startsWith(path.resolve(dir))).toBe(true); }
  });

  it('a file of one scope cannot be opened, statted or removed from another; missing and foreign look alike (AC-4)', async () => {
    const { store } = world();
    const ref = await store.put(PERSONAL_SCOPE, 'mine.txt', 'text/plain', stream('private'));
    for (const id of [ref.fileId, '00000000-0000-4000-8000-000000000000', '../../etc/passwd']) {
      await refused(store.open(OTHER, id), 'not-found');
      await refused(store.stat(OTHER, id), 'not-found');
      await refused(store.remove(OTHER, id), 'not-found');
      await refused(store.tempPath(OTHER, id), 'not-found');
    }
    await store.remove(PERSONAL_SCOPE, ref.fileId);
    await refused(store.open(PERSONAL_SCOPE, ref.fileId), 'not-found');
  });

  it('an expired file is refused before the sweep; the sweep removes only expired files and orphans (AC-5)', async () => {
    const w = world();
    const old = await w.store.put(PERSONAL_SCOPE, 'old.txt', 'text/plain', stream('old'));
    w.at('2026-11-21T10:30:00Z');
    const fresh = await w.store.put(PERSONAL_SCOPE, 'fresh.txt', 'text/plain', stream('fresh'));
    w.at('2026-11-21T11:10:00Z');
    await refused(w.store.open(PERSONAL_SCOPE, old.fileId), 'expired');
    const orphan = path.join(w.dir, 'incoming', 'left.part');
    fs.writeFileSync(orphan, 'x');
    fs.utimesSync(orphan, new Date('2026-11-21T09:00:00Z'), new Date('2026-11-21T09:00:00Z'));
    expect(await w.store.sweep(new Date('2026-11-21T11:10:00Z'))).toBe(1);
    expect(fs.existsSync(orphan)).toBe(false);
    expect((await read(await w.store.open(PERSONAL_SCOPE, fresh.fileId))).toString()).toBe('fresh');
    expect(filesUnder(w.dir)).toHaveLength(1);
  });
});
