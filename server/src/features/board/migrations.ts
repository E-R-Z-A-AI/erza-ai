import type { Migration } from '../../shared/infrastructure/database/index.ts';

export const BOARD_MIGRATIONS: readonly Migration[] = [
  {
    id: '001-board',
    up: `CREATE TABLE board_counter (project_id TEXT PRIMARY KEY, last_number INTEGER NOT NULL, scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL);
CREATE TABLE board_card (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL, number INTEGER NOT NULL,
  title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL, priority TEXT NOT NULL DEFAULT 'none', labels JSONB NOT NULL DEFAULT '[]',
  assignee JSONB, criteria JSONB NOT NULL DEFAULT '[]', links JSONB NOT NULL DEFAULT '{"files":[],"branch":null}',
  parent_id TEXT REFERENCES board_card(id), budget_usd DOUBLE PRECISION, blocked_reason TEXT,
  position DOUBLE PRECISION NOT NULL, version INTEGER NOT NULL DEFAULT 1,
  done_by TEXT, done_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL,
  UNIQUE (project_id, number),
  CHECK (status <> 'done' OR COALESCE(done_by, '') = 'person')
);
CREATE INDEX board_card_list ON board_card (project_id, status, position);
CREATE INDEX board_card_parent ON board_card (parent_id);
CREATE TABLE board_dependency (card_id TEXT NOT NULL REFERENCES board_card(id) ON DELETE CASCADE, blocked_by TEXT NOT NULL REFERENCES board_card(id) ON DELETE CASCADE, PRIMARY KEY (card_id, blocked_by));
CREATE INDEX board_dependency_by ON board_dependency (blocked_by);
CREATE TABLE board_run (session_id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES board_card(id) ON DELETE CASCADE, assignee JSONB, started_at TEXT NOT NULL, ended_at TEXT, outcome TEXT, cost_usd DOUBLE PRECISION, files_written INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL);
CREATE INDEX board_run_card ON board_run (card_id, seq);
CREATE TABLE board_activity (id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES board_card(id) ON DELETE CASCADE, at TEXT NOT NULL, actor JSONB NOT NULL, kind TEXT NOT NULL, text TEXT, data JSONB NOT NULL DEFAULT '{}');
CREATE INDEX board_activity_card ON board_activity (card_id, at DESC);
CREATE TABLE board_import (project_id TEXT PRIMARY KEY, imported_at TEXT NOT NULL, cards INTEGER NOT NULL);`,
  },
  {
    id: '002-board-kit-task',
    up: `UPDATE board_card SET links = jsonb_set(links, '{task}', 'null'::jsonb) WHERE links->'task' IS NULL;
ALTER TABLE board_card ALTER COLUMN links SET DEFAULT '{"files":[],"branch":null,"task":null}';`,
  },
  {
    id: '003-board-waiting-stays-todo',
    up: `UPDATE board_card SET status = 'todo', blocked_reason = NULL, version = version + 1 WHERE status = 'blocked' AND blocked_reason LIKE 'Waiting for %';`,
  },
  {
    id: '004-board-epic',
    up: `ALTER TABLE board_card ADD COLUMN kind TEXT NOT NULL DEFAULT 'card';`,
  },
  {
    id: '005-board-gate',
    up: `ALTER TABLE board_card ADD COLUMN done_when TEXT;
ALTER TABLE board_card ADD COLUMN non_code BOOLEAN NOT NULL DEFAULT FALSE;
CREATE TABLE board_gate (card_id TEXT NOT NULL REFERENCES board_card(id) ON DELETE CASCADE, session_id TEXT NOT NULL, state TEXT NOT NULL, reasons JSONB NOT NULL, checker JSONB, built_at TEXT NOT NULL, PRIMARY KEY (card_id, session_id));`,
  },
  {
    id: '006-board-kit-removed',
    up: `CREATE TABLE board_kit_removed (project_id TEXT NOT NULL, task TEXT NOT NULL, PRIMARY KEY (project_id, task));`,
  },
  {
    id: '007-board-proposals',
    up: `CREATE TABLE board_proposal (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, card_id TEXT, kind TEXT NOT NULL, payload JSONB NOT NULL, reason TEXT NOT NULL, evidence JSONB NOT NULL, state TEXT NOT NULL, created_at TEXT NOT NULL, decided_at TEXT, dedupe_key TEXT NOT NULL, basis_version INTEGER, scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL);
CREATE UNIQUE INDEX board_proposal_open ON board_proposal (dedupe_key) WHERE state = 'open';
CREATE INDEX board_proposal_project ON board_proposal (project_id, state);
CREATE INDEX board_proposal_key ON board_proposal (dedupe_key);
CREATE TABLE board_agent_fit (project_id TEXT NOT NULL, assignee_key TEXT NOT NULL, label TEXT NOT NULL, approved INTEGER NOT NULL DEFAULT 0, changes INTEGER NOT NULL DEFAULT 0, blocked INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (project_id, assignee_key, label));`,
  },
  {
    id: '008-board-kit-task-unique',
    up: `UPDATE board_card SET links = jsonb_set(links, '{task}', 'null'::jsonb)
  WHERE id IN (SELECT id FROM (SELECT id, row_number() OVER (PARTITION BY project_id, links->>'task' ORDER BY number) AS n FROM board_card WHERE links->>'task' IS NOT NULL) d WHERE d.n > 1);
CREATE UNIQUE INDEX board_card_kit_task ON board_card (project_id, (links->>'task')) WHERE links->>'task' IS NOT NULL;`,
  },
];
