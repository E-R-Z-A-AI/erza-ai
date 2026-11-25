import type { TestCase } from '../../../../../contracts/workflow-tests.ts';
import { migrate, type Database, type DatabaseProviders, type Migration } from '../../../shared/infrastructure/database/index.ts';

// Beside the draft, not in the definition: editing a test is not a new version of the workflow, never changes its hash, and never travels with an export.
const MIGRATIONS: readonly Migration[] = [
  { id: '001-workflow-tests', up: 'CREATE TABLE workflow_test (workflow_id TEXT PRIMARY KEY REFERENCES workflow (id) ON DELETE CASCADE, cases JSONB NOT NULL, updated_at TEXT NOT NULL);' },
];

export class WorkflowTestStore {
  private readonly databases: DatabaseProviders;
  private ready: Promise<Database> | null = null;
  constructor(databases: DatabaseProviders) { this.databases = databases; }

  private db(): Promise<Database> {
    this.ready ??= this.databases.store('structured').then(async (db) => { await migrate(db, 'workflow-tests', MIGRATIONS); return db; });
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  async cases(workflowId: string): Promise<TestCase[]> {
    const row = (await (await this.db()).query<{ cases: unknown }>('SELECT cases FROM workflow_test WHERE workflow_id = $1', [workflowId]))[0];
    if (!row) return [];
    return (typeof row.cases === 'string' ? JSON.parse(row.cases) : row.cases) as TestCase[];
  }

  async save(workflowId: string, cases: TestCase[]): Promise<void> {
    await (await this.db()).run('INSERT INTO workflow_test (workflow_id, cases, updated_at) VALUES ($1, $2, $3) ON CONFLICT (workflow_id) DO UPDATE SET cases = $2, updated_at = $3', [workflowId, JSON.stringify(cases), new Date().toISOString()]);
  }
}
