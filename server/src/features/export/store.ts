import { randomUUID } from 'node:crypto';
import { migrate, type Database, type DatabaseProviders, type Migration } from '../../shared/infrastructure/database/index.ts';

export const EXPORT_MIGRATIONS: readonly Migration[] = [
  {
    id: '001-export',
    up: `CREATE TABLE export_record (export_id TEXT PRIMARY KEY, workflow_version_id TEXT NOT NULL, created_at TEXT NOT NULL, actor TEXT NOT NULL, env_schema_hash TEXT NOT NULL);
CREATE TABLE import_receipt (import_id TEXT PRIMARY KEY, created JSONB NOT NULL, created_at TEXT NOT NULL);`,
  },
  {
    id: '002-export-release',
    up: `ALTER TABLE export_record ADD COLUMN workflow_id TEXT;
ALTER TABLE export_record ADD COLUMN bundle_id TEXT;
ALTER TABLE export_record ADD COLUMN audience TEXT;
ALTER TABLE export_record ADD COLUMN release INTEGER;
ALTER TABLE export_record ADD COLUMN knowledge_hash TEXT;
ALTER TABLE export_record ADD COLUMN key_id TEXT;
ALTER TABLE export_record ADD COLUMN eval_cases INTEGER;
ALTER TABLE export_record ADD COLUMN eval_passed INTEGER;`,
  },
];

export interface ExportRecord {
  exportId: string; workflowVersionId: string; createdAt: string; actor: string; envSchemaHash: string;
  workflowId: string | null; bundleId: string | null; audience: string | null; release: number | null; knowledgeHash: string | null; keyId: string | null; evalCases: number | null; evalPassed: number | null;
}
export interface Created { kind: string; id: string }
export interface ImportReceipt { importId: string; created: Created[] }

export class ExportStore {
  private ready: Promise<Database> | null = null;
  private readonly databases: DatabaseProviders;
  constructor(databases: DatabaseProviders) { this.databases = databases; }

  private db(): Promise<Database> {
    this.ready ??= this.databases.store('structured').then(async (db) => { await migrate(db, 'export', EXPORT_MIGRATIONS); return db; });
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  async recordExport(r: Omit<ExportRecord, 'createdAt'>): Promise<ExportRecord> {
    const createdAt = new Date().toISOString();
    await (await this.db()).run(
      'INSERT INTO export_record (export_id, workflow_version_id, created_at, actor, env_schema_hash, workflow_id, bundle_id, audience, release, knowledge_hash, key_id, eval_cases, eval_passed) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)',
      [r.exportId, r.workflowVersionId, createdAt, r.actor, r.envSchemaHash, r.workflowId, r.bundleId, r.audience, r.release, r.knowledgeHash, r.keyId, r.evalCases, r.evalPassed],
    );
    return { ...r, createdAt };
  }

  async nextRelease(workflowId: string, audience: string): Promise<number> {
    const row = (await (await this.db()).query<{ n: string | number | null }>('SELECT MAX(release) AS n FROM export_record WHERE workflow_id = $1 AND audience = $2', [workflowId, audience]))[0];
    return Number(row?.n ?? 0) + 1;
  }

  async receipt(created: Created[]): Promise<ImportReceipt> {
    const importId = randomUUID();
    await (await this.db()).run('INSERT INTO import_receipt (import_id, created, created_at) VALUES ($1, $2, $3)', [importId, JSON.stringify(created), new Date().toISOString()]);
    return { importId, created };
  }

  async receiptOf(importId: string): Promise<ImportReceipt | null> {
    const row = (await (await this.db()).query<{ import_id: string; created: unknown }>('SELECT * FROM import_receipt WHERE import_id = $1', [importId]))[0];
    return row ? { importId: row.import_id, created: (typeof row.created === 'string' ? JSON.parse(row.created) : row.created) as Created[] } : null;
  }

  async forget(importId: string): Promise<void> { await (await this.db()).run('DELETE FROM import_receipt WHERE import_id = $1', [importId]); }
}
