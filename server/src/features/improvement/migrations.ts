import type { Migration } from '../../shared/infrastructure/database/index.ts';

export const IMPROVEMENT_MIGRATIONS: readonly Migration[] = [
  {
    id: '001-improvement',
    up: `CREATE TABLE improvement_proposal (id TEXT PRIMARY KEY, target JSONB NOT NULL, target_key TEXT NOT NULL, project_id TEXT, before TEXT NOT NULL, after TEXT NOT NULL, reason TEXT NOT NULL, evidence JSONB NOT NULL, created_at TEXT NOT NULL, state TEXT NOT NULL, decided_at TEXT, scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL);
CREATE INDEX improvement_target ON improvement_proposal (target_key, state);`,
  },
];
