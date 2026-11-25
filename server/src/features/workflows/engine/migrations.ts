import type { Migration } from '../../../shared/infrastructure/database/index.ts';
import { ACTION_MIGRATIONS } from '../actions/migrations.ts';

export const RUN_MIGRATIONS: readonly Migration[] = [
  {
    id: '001-runs',
    up: `CREATE TABLE run (id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL, version_id TEXT NOT NULL, adapter TEXT NOT NULL, scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL, run_as TEXT NOT NULL, project_id TEXT, trigger_ref JSONB, state TEXT NOT NULL, input JSONB NOT NULL, vars JSONB NOT NULL, output JSONB, failure TEXT, idempotency_key TEXT, lease_owner TEXT, lease_until BIGINT, last_seq INTEGER NOT NULL DEFAULT 0, started_at TEXT NOT NULL, finished_at TEXT);
CREATE UNIQUE INDEX run_idempotency ON run (scope_kind, scope_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX run_by_state ON run (state);
CREATE TABLE run_step (run_id TEXT NOT NULL REFERENCES run (id) ON DELETE CASCADE, visit INTEGER NOT NULL, attempt INTEGER NOT NULL, node_id TEXT NOT NULL, state TEXT NOT NULL, input JSONB, output JSONB, handle JSONB, cost_usd DOUBLE PRECISION, ms INTEGER, error TEXT, started_at TEXT NOT NULL, PRIMARY KEY (run_id, visit, attempt));
CREATE TABLE run_event (run_id TEXT NOT NULL REFERENCES run (id) ON DELETE CASCADE, seq INTEGER NOT NULL, at TEXT NOT NULL, event JSONB NOT NULL, PRIMARY KEY (run_id, seq));
CREATE TABLE run_interrupt (id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES run (id) ON DELETE CASCADE, node_id TEXT NOT NULL, state TEXT NOT NULL, interrupt JSONB NOT NULL, decision JSONB, due_at BIGINT, created_at TEXT NOT NULL, answered_by TEXT);
CREATE INDEX run_interrupt_open ON run_interrupt (state);`,
  },
  { id: '002-run-reserve', up: 'ALTER TABLE run ADD COLUMN reserve_usd DOUBLE PRECISION;' },
  { id: '003-run-parent', up: `ALTER TABLE run ADD COLUMN parent_run_id TEXT;
ALTER TABLE run_interrupt ADD COLUMN awaits_run TEXT;
CREATE INDEX run_by_parent ON run (parent_run_id);
CREATE INDEX run_interrupt_awaits ON run_interrupt (awaits_run);` },
  { id: '004-approval-grants', up: `CREATE TABLE approval_grant (id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL, tool_key TEXT NOT NULL, granted_by TEXT NOT NULL, granted_at TEXT NOT NULL, expires_at BIGINT NOT NULL);
CREATE UNIQUE INDEX approval_grant_tool ON approval_grant (workflow_id, tool_key);` },
  { id: '005-trace-links', up: `ALTER TABLE run_step ADD COLUMN tokens_in INTEGER;
ALTER TABLE run_step ADD COLUMN tokens_out INTEGER;
ALTER TABLE run ADD COLUMN parent_node_id TEXT;` },
  { id: '006-run-indexes', up: `CREATE INDEX run_by_scope_started ON run (scope_kind, scope_id, started_at DESC);
CREATE INDEX run_by_workflow_started ON run (workflow_id, scope_kind, scope_id, started_at DESC, id DESC);
CREATE INDEX run_step_started ON run_step (started_at);
CREATE INDEX run_interrupt_by_run ON run_interrupt (run_id);
CREATE INDEX run_interrupt_due ON run_interrupt (due_at) WHERE state = 'open' AND due_at IS NOT NULL;
CREATE INDEX run_event_route ON run_event (run_id) WHERE event->>'kind' = 'route';` },
  { id: '007-run-spend', up: `CREATE TABLE run_spend_month (scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL, month TEXT NOT NULL, usd DOUBLE PRECISION NOT NULL DEFAULT 0, PRIMARY KEY (scope_kind, scope_id, month));
INSERT INTO run_spend_month (scope_kind, scope_id, month, usd) SELECT r.scope_kind, r.scope_id, substr(s.started_at, 1, 7), SUM(s.cost_usd) FROM run_step s JOIN run r ON r.id = s.run_id WHERE s.cost_usd IS NOT NULL GROUP BY r.scope_kind, r.scope_id, substr(s.started_at, 1, 7);
CREATE INDEX run_reserved ON run (scope_kind, scope_id, started_at) WHERE reserve_usd IS NOT NULL;
CREATE INDEX run_finished ON run (finished_at) WHERE finished_at IS NOT NULL;` },
  { id: '008-map-items', up: `CREATE TABLE run_map_item (run_id TEXT NOT NULL REFERENCES run (id) ON DELETE CASCADE, node_key TEXT NOT NULL, idx INTEGER NOT NULL, input JSONB NOT NULL, state TEXT NOT NULL DEFAULT 'new', child_run_id TEXT, result JSONB, error TEXT, PRIMARY KEY (run_id, node_key, idx));
CREATE INDEX run_map_item_started ON run_map_item (run_id, node_key) WHERE state = 'started';` },
  { id: '009-run-schedule-root', up: `ALTER TABLE run ADD COLUMN schedule_root_at TEXT;
WITH RECURSIVE tree(id, root_at) AS (
  SELECT r.id, r.started_at FROM run r WHERE r.trigger_ref->>'kind' = 'schedule'
  UNION SELECT c.id, t.root_at FROM run c JOIN tree t ON c.parent_run_id = t.id
) UPDATE run SET schedule_root_at = tree.root_at FROM tree WHERE run.id = tree.id;
CREATE INDEX run_schedule_root ON run (scope_kind, scope_id, schedule_root_at) WHERE schedule_root_at IS NOT NULL;` },
  { id: '010-run-item', up: `ALTER TABLE run ADD COLUMN attended BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE run ADD COLUMN item JSONB;
ALTER TABLE run_map_item ADD COLUMN label TEXT;
UPDATE run SET attended = true WHERE parent_run_id IS NULL AND trigger_ref->>'kind' = 'manual';` },
  ...ACTION_MIGRATIONS,
  { id: '011-card-keys', up: 'CREATE TABLE workflow_card_key (workflow_id TEXT NOT NULL, project_id TEXT NOT NULL, key TEXT NOT NULL, card_id TEXT, run_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (workflow_id, project_id, key));' },
  { id: '012-run-card', up: `ALTER TABLE run_map_item ADD COLUMN facts JSONB;
CREATE UNIQUE INDEX run_open_card ON run ((item->>'cardId')) WHERE item->>'cardId' IS NOT NULL AND state NOT IN ('finished', 'failed', 'cancelled');` },
  { id: '013-run-single', up: `ALTER TABLE run ADD COLUMN single_key TEXT;
CREATE UNIQUE INDEX run_open_single ON run (single_key) WHERE single_key IS NOT NULL AND state NOT IN ('finished', 'failed', 'cancelled');` },
  { id: '014-map-item-attempts', up: `ALTER TABLE run_map_item ADD COLUMN attempts INTEGER NOT NULL DEFAULT 1;
ALTER TABLE run_map_item ADD COLUMN closed BOOLEAN NOT NULL DEFAULT false;` },
];
