import type { Migration } from '../../../shared/infrastructure/database/index.ts';

export const PERMISSION_MIGRATIONS: readonly Migration[] = [
  {
    id: '001-workflow-permissions',
    up: `CREATE TABLE workflow_manifest (version_id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL REFERENCES workflow (id) ON DELETE CASCADE, hash TEXT NOT NULL, manifest JSONB NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE workflow_manifest_approval (version_id TEXT PRIMARY KEY REFERENCES workflow_manifest (version_id) ON DELETE CASCADE, workflow_id TEXT NOT NULL, hash TEXT NOT NULL, approved_by TEXT NOT NULL, approved_at TEXT NOT NULL, widened JSONB NOT NULL, three_way_off BOOLEAN NOT NULL DEFAULT FALSE);
CREATE RULE workflow_manifest_insert_only AS ON UPDATE TO workflow_manifest DO INSTEAD NOTHING;
CREATE RULE workflow_manifest_approval_insert_only AS ON UPDATE TO workflow_manifest_approval DO INSTEAD NOTHING;
CREATE INDEX workflow_manifest_by_workflow ON workflow_manifest (workflow_id);`,
  },
  { id: '002-run-taint', up: 'CREATE TABLE run_taint (run_id TEXT PRIMARY KEY, node_id TEXT NOT NULL, source TEXT NOT NULL, at TEXT NOT NULL);' },
];
