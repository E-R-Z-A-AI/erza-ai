import type { Migration } from '../../../shared/infrastructure/database/index.ts';

// Ids only; never exported, like approval_grant.
export const ACTION_MIGRATIONS: readonly Migration[] = [
  { id: '010-action-exposure', up: 'CREATE TABLE action_exposure (action_id TEXT NOT NULL, scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL, exposed_by TEXT NOT NULL, exposed_at TEXT NOT NULL, PRIMARY KEY (action_id, scope_kind, scope_id));' },
];
