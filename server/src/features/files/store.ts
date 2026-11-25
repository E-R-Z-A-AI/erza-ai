import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { FileRef } from '../../../../contracts/files.ts';
import type { Audit } from '../../shared/audit.ts';
import { migrate, type Database, type DatabaseProviders, type Migration } from '../../shared/infrastructure/database/index.ts';
import type { Scope } from '../access/index.ts';
import { ZipReader } from '../../shared/zip.ts';
import { cleanName } from './name.ts';
import { FileRefused, type FileOrigin, type FileStat, type FileStore } from './port.ts';
import { declaredKind, isLie, sniff, SNIFF_BYTES } from './sniff.ts';

export const FILE_MIGRATIONS: readonly Migration[] = [{
  id: '001-files',
  up: `CREATE TABLE stored_file (file_id TEXT PRIMARY KEY, scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, declared_mime TEXT, size BIGINT NOT NULL, sha256 TEXT NOT NULL, run_id TEXT, node_id TEXT, source TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE INDEX stored_file_scope ON stored_file (scope_kind, scope_id);
CREATE INDEX stored_file_expires ON stored_file (expires_at);
CREATE INDEX stored_file_run ON stored_file (run_id);`,
}];

export interface FileLimits { maxBytes: number; maxTotalBytes: number; maxPerRun: number; retentionHours: number; sweepMinutes: number; types: string[] }
export interface FileStoreDeps { databases: DatabaseProviders; dir: string; limits: FileLimits; audit?: Audit; now?: () => Date }

interface Row { file_id: string; scope_kind: string; scope_id: string; name: string; mime: string; declared_mime: string | null; size: string | number; run_id: string | null; node_id: string | null; source: FileOrigin['source']; created_at: string; expires_at: string }

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const INCOMING = 'incoming';
const COPIES = 'copies';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Bytes on disk under a path built only from the scope's hash and a random id, never the name; one row per file.
export class DiskFileStore implements FileStore {
  private ready: Promise<Database> | null = null;
  private readonly now: () => Date;
  private readonly d: FileStoreDeps;

  constructor(deps: FileStoreDeps) { this.d = deps; this.now = deps.now ?? (() => new Date()); }

  private db(): Promise<Database> {
    this.ready ??= this.d.databases.store('structured').then(async (db) => { await migrate(db, 'files', FILE_MIGRATIONS); return db; });
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  private pathOf(scope: Scope, fileId: string): string {
    const owner = createHash('sha256').update(`${scope.kind}:${scope.id}`).digest('hex').slice(0, 32);
    return path.join(this.d.dir, scope.kind, owner, fileId.slice(0, 2), fileId);
  }

  private refuse(code: FileRefused['code'], message: string): never {
    this.d.audit?.({ actor: 'app', area: 'workflows', action: 'file refused', detail: code, outcome: 'refused' });
    throw new FileRefused(code, message);
  }

  async put(scope: Scope, rawName: string, declaredMime: string, body: ReadableStream<Uint8Array>, meta: FileOrigin = { source: 'upload' }): Promise<FileRef> {
    const db = await this.db();
    const { limits } = this.d;
    if (meta.runId) {
      const [{ n }] = await db.query<{ n: string | number }>('SELECT COUNT(*) AS n FROM stored_file WHERE run_id = $1', [meta.runId]);
      if (Number(n) >= limits.maxPerRun) { await body.cancel().catch(() => {}); this.refuse('run-limit', `A run may store at most ${limits.maxPerRun} files.`); }
    }
    const name = cleanName(rawName);
    const fileId = randomUUID();
    const incoming = path.join(this.d.dir, INCOMING);
    fs.mkdirSync(incoming, { recursive: true });
    const temp = path.join(incoming, `${fileId}.part`);
    const hash = createHash('sha256');
    const head: Uint8Array[] = [];
    let headBytes = 0;
    let size = 0;
    const out = await fs.promises.open(temp, 'wx');
    const reader = body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > limits.maxBytes) { await reader.cancel().catch(() => {}); this.refuse('too-large', `A file may be at most ${limits.maxBytes} bytes.`); }
        if (headBytes < SNIFF_BYTES) { head.push(value.subarray(0, SNIFF_BYTES - headBytes)); headBytes += Math.min(value.length, SNIFF_BYTES - headBytes); }
        hash.update(value);
        await out.write(value);
      }
      await out.close();
      const found = sniff(Buffer.concat(head), name, () => new ZipReader(fs.readFileSync(temp), 0).names());
      if (!found || !limits.types.includes(found.type)) this.refuse('type-not-allowed', 'This kind of file is not accepted.');
      if (isLie(declaredKind(declaredMime), found.kind)) this.refuse('mime-lie', 'The file does not hold what its type says.');
      if (found.kind === 'json') { try { JSON.parse(fs.readFileSync(temp, 'utf8')); } catch { this.refuse('type-not-allowed', 'The file is named .json but does not hold JSON.'); } }
      const [{ total }] = await db.query<{ total: string | number | null }>('SELECT SUM(size) AS total FROM stored_file');
      if (Number(total ?? 0) + size > limits.maxTotalBytes) this.refuse('quota', 'The file store is full; remove files or raise ACC_FILES_MAX_TOTAL_BYTES.');
      const target = this.pathOf(scope, fileId);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.renameSync(temp, target);
      const created = this.now();
      await db.run(
        'INSERT INTO stored_file (file_id, scope_kind, scope_id, name, mime, declared_mime, size, sha256, run_id, node_id, source, created_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)',
        [fileId, scope.kind, scope.id, name, found.mime, declaredMime || null, size, hash.digest('hex'), meta.runId ?? null, meta.nodeId ?? null, meta.source, created.toISOString(), new Date(created.getTime() + limits.retentionHours * HOUR_MS).toISOString()],
      ).catch((e) => { fs.rmSync(target, { force: true }); throw e; });
      this.d.audit?.({ actor: 'app', area: 'workflows', action: 'file stored', detail: `${scope.kind}, ${size} bytes, ${found.type}, ${meta.source}`, outcome: 'ok' });
      return { fileId, name, mime: found.mime, size };
    } finally {
      await out.close().catch(() => {});
      fs.rmSync(temp, { force: true });
    }
  }

  // Missing and foreign files look the same, so a caller learns nothing about another scope.
  private async row(scope: Scope, fileId: string): Promise<Row> {
    const missing = () => new FileRefused('not-found', 'There is no such file.');
    if (!UUID.test(fileId)) throw missing();
    const row = (await (await this.db()).query<Row>('SELECT * FROM stored_file WHERE file_id = $1', [fileId]))[0];
    if (!row || row.scope_kind !== scope.kind || row.scope_id !== scope.id) throw missing();
    if (row.expires_at <= this.now().toISOString()) throw new FileRefused('expired', 'The file has expired and is no longer kept.');
    return row;
  }

  async open(scope: Scope, fileId: string): Promise<ReadableStream<Uint8Array>> {
    await this.row(scope, fileId);
    return Readable.toWeb(fs.createReadStream(this.pathOf(scope, fileId))) as ReadableStream<Uint8Array>;
  }

  async stat(scope: Scope, fileId: string): Promise<FileStat> {
    const r = await this.row(scope, fileId);
    return {
      fileId: r.file_id, name: r.name, mime: r.mime, size: Number(r.size), scope, createdAt: r.created_at, expiresAt: r.expires_at, declaredMime: r.declared_mime,
      origin: { source: r.source, ...(r.run_id ? { runId: r.run_id } : {}), ...(r.node_id ? { nodeId: r.node_id } : {}) },
    };
  }

  async remove(scope: Scope, fileId: string): Promise<void> {
    await this.row(scope, fileId);
    await (await this.db()).run('DELETE FROM stored_file WHERE file_id = $1', [fileId]);
    fs.rmSync(this.pathOf(scope, fileId), { force: true });
  }

  async tempPath(scope: Scope, fileId: string): Promise<{ path: string; release(): Promise<void> }> {
    await this.row(scope, fileId);
    const dir = path.join(this.d.dir, COPIES);
    fs.mkdirSync(dir, { recursive: true });
    const copy = path.join(dir, randomUUID());
    fs.copyFileSync(this.pathOf(scope, fileId), copy);
    return { path: copy, release: async () => { fs.rmSync(copy, { force: true }); } };
  }

  // A removed run takes its files with it.
  async removeRuns(runIds: readonly string[]): Promise<number> {
    if (!runIds.length) return 0;
    const db = await this.db();
    const rows = await db.query<Row>('SELECT * FROM stored_file WHERE run_id = ANY($1::text[])', [runIds]);
    for (const r of rows) {
      fs.rmSync(this.pathOf({ kind: r.scope_kind as Scope['kind'], id: r.scope_id }, r.file_id), { force: true });
      await db.run('DELETE FROM stored_file WHERE file_id = $1', [r.file_id]);
    }
    return rows.length;
  }

  async sweep(now: Date): Promise<number> {
    const db = await this.db();
    const expired = await db.query<Row>('SELECT * FROM stored_file WHERE expires_at <= $1', [now.toISOString()]);
    for (const r of expired) {
      fs.rmSync(this.pathOf({ kind: r.scope_kind as Scope['kind'], id: r.scope_id }, r.file_id), { force: true });
      await db.run('DELETE FROM stored_file WHERE file_id = $1', [r.file_id]);
    }
    // A crash mid-upload or mid-tool leaves a part or a copy; one older than a sweep interval is an orphan.
    const before = now.getTime() - this.d.limits.sweepMinutes * MINUTE_MS;
    for (const dir of [INCOMING, COPIES].map((d) => path.join(this.d.dir, d))) {
      for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
        const p = path.join(dir, f);
        if (fs.statSync(p).mtimeMs < before) fs.rmSync(p, { force: true });
      }
    }
    if (expired.length) this.d.audit?.({ actor: 'app', area: 'workflows', action: 'file swept', detail: `${expired.length} files`, outcome: 'ok' });
    return expired.length;
  }
}
