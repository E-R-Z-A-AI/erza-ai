import type { Migration } from '../../shared/infrastructure/database/index.ts';

export const AGILE_MIGRATIONS: readonly Migration[] = [
  {
    id: '001-estimate',
    up: `CREATE TABLE card_estimate (card_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, usd DOUBLE PRECISION NOT NULL, minutes DOUBLE PRECISION, review_rounds INTEGER NOT NULL, made_by TEXT NOT NULL, basis TEXT NOT NULL, confidence TEXT NOT NULL, at TEXT NOT NULL);
CREATE INDEX card_estimate_project ON card_estimate (project_id);`,
  },
  {
    id: '002-iterations',
    up: `CREATE TABLE agile_iteration (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL, name TEXT NOT NULL, goal TEXT NOT NULL DEFAULT '',
  starts_at TEXT NOT NULL, ends_at TEXT NOT NULL, state TEXT NOT NULL,
  capacity_reviews INTEGER NOT NULL, capacity_usd DOUBLE PRECISION,
  committed_at TEXT, ended_at TEXT, closed_at TEXT, created_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX agile_iteration_project ON agile_iteration (project_id, starts_at);
CREATE UNIQUE INDEX agile_iteration_one_active ON agile_iteration (project_id) WHERE state = 'active';
CREATE TABLE agile_iteration_card (
  iteration_id TEXT NOT NULL REFERENCES agile_iteration(id) ON DELETE CASCADE, card_id TEXT NOT NULL,
  committed BOOLEAN NOT NULL DEFAULT FALSE, held BOOLEAN NOT NULL DEFAULT TRUE, carried BOOLEAN NOT NULL DEFAULT FALSE, added_at TEXT NOT NULL,
  PRIMARY KEY (iteration_id, card_id)
);
CREATE UNIQUE INDEX agile_iteration_card_one ON agile_iteration_card (card_id) WHERE held;
CREATE TABLE agile_iteration_change (id TEXT PRIMARY KEY, iteration_id TEXT NOT NULL REFERENCES agile_iteration(id) ON DELETE CASCADE, at TEXT NOT NULL, actor TEXT NOT NULL, kind TEXT NOT NULL, card_id TEXT NOT NULL, reason TEXT NOT NULL);`,
  },
  {
    id: '003-release-stranded',
    up: `UPDATE agile_iteration_card SET carried = TRUE WHERE NOT carried AND NOT held AND iteration_id IN (SELECT id FROM agile_iteration WHERE state = 'closed');`,
  },
  {
    id: '004-rituals',
    up: `CREATE TABLE agile_ritual_state (project_id TEXT NOT NULL, ritual TEXT NOT NULL, last_hash TEXT, last_at TEXT, enabled BOOLEAN, hour INTEGER, channels BOOLEAN, scheduled BOOLEAN NOT NULL DEFAULT FALSE, PRIMARY KEY (project_id, ritual));
CREATE TABLE agile_iteration_report (iteration_id TEXT NOT NULL, kind TEXT NOT NULL, project_id TEXT NOT NULL, json TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (iteration_id, kind));`,
  },
  {
    id: '005-exchange',
    up: `CREATE TABLE import_preview (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, json TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE TABLE agile_mapping (project_id TEXT NOT NULL, name TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (project_id, name));
CREATE TABLE agile_external (card_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, ext_id TEXT NOT NULL, url TEXT, source TEXT);
CREATE UNIQUE INDEX agile_external_ext ON agile_external (project_id, ext_id);`,
  },
];
