import type { Migration } from '../../shared/infrastructure/database/index.ts';

// question_hash stands in for the question, so no text of an answer or a question is kept.
export const ANSWER_RECORD_MIGRATIONS: readonly Migration[] = [
  {
    id: '001-answer-record',
    up: `CREATE TABLE answer_record (id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, scope_id TEXT NOT NULL, route TEXT NOT NULL, latency_ms INTEGER NOT NULL, tokens INTEGER, sources JSONB NOT NULL, question_hash TEXT NOT NULL, mark TEXT, asked_again_ms INTEGER, at TEXT NOT NULL);
CREATE INDEX answer_record_scope ON answer_record (scope_id, actor_id, at);`,
  },
];
