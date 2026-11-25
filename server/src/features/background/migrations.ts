import type { Migration } from '../../shared/infrastructure/database/index.ts';

export const BACKGROUND_MIGRATIONS: readonly Migration[] = [
  {
    id: '001-background',
    up: `CREATE TABLE background_setting (owner_id TEXT PRIMARY KEY, choice JSONB NOT NULL, monthly_cap_usd DOUBLE PRECISION, paused BOOLEAN NOT NULL);
CREATE TABLE project_consent (project_id TEXT PRIMARY KEY, decided_at TEXT NOT NULL, decision TEXT NOT NULL, model JSONB NOT NULL, shown_plan JSONB NOT NULL);
CREATE TABLE consent_ask (project_id TEXT PRIMARY KEY, asked_at TEXT NOT NULL);
CREATE TABLE background_run (run_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, trigger TEXT NOT NULL, spent_usd DOUBLE PRECISION NOT NULL, started_at TEXT NOT NULL);
CREATE TABLE background_input (project_id TEXT PRIMARY KEY, hash TEXT NOT NULL);`,
  },
  {
    id: '002-charges-and-digests',
    up: `CREATE TABLE background_charge (id TEXT PRIMARY KEY, project_id TEXT, kind TEXT NOT NULL, usd DOUBLE PRECISION NOT NULL, at TEXT NOT NULL);
CREATE INDEX background_charge_at ON background_charge (at);
CREATE TABLE background_digest (project_id TEXT PRIMARY KEY, at TEXT NOT NULL);`,
  },
];
